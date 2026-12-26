-- 0463_receipt_retry: u-close-money (MW-3). Expand-only; R3 money, REVIEW_REQUIRED.
-- A receipt whose consumer failed event_consumers.max_attempts times is never claimed again, and a ledger.posting one stops the lock of its month.
-- After the cause is repaired the operator puts named receipts back in the queue with event_receipts_retry (script: src/db/receipt-retry.ts); each one is
-- written down with the attempts it had, who did it and why. The owner role of the database only; no group role may read the record or call the function.
CREATE TABLE public.ops_receipt_retries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  receipt_id uuid NOT NULL,
  consumer text NOT NULL,
  event_id uuid NOT NULL,
  attempts integer NOT NULL,
  operator_name text NOT NULL,
  os_user text NOT NULL,
  db_user text NOT NULL,
  reason text NOT NULL,
  retried_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT ops_receipt_retries_check CHECK (length(btrim(operator_name)) BETWEEN 2 AND 80 AND length(btrim(reason)) BETWEEN 10 AND 500 AND length(os_user) BETWEEN 1 AND 80)
);--> statement-breakpoint
ALTER TABLE public.ops_receipt_retries ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.ops_receipt_retries FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER ops_receipt_retries_immutable BEFORE UPDATE OR DELETE ON public.ops_receipt_retries FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.ops_receipt_retries ENABLE ALWAYS TRIGGER ops_receipt_retries_immutable;--> statement-breakpoint
CREATE TRIGGER ops_receipt_retries_no_truncate BEFORE TRUNCATE ON public.ops_receipt_retries FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.ops_receipt_retries ENABLE ALWAYS TRIGGER ops_receipt_retries_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.ops_receipt_retries', 'platform', 'platform/observability', '{}', 'event_receipts_retry (src/db/receipt-retry.ts, as the database owner)', 'none');--> statement-breakpoint
CREATE FUNCTION public.event_receipts_retry(p_consumer text, p_receipts uuid[], p_operator text, p_os_user text, p_reason text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_max integer;
  v_ids uuid[] := ARRAY(SELECT DISTINCT x FROM unnest(p_receipts) x WHERE x IS NOT NULL);
  v_stuck integer;
BEGIN
  SELECT c.max_attempts INTO v_max FROM public.event_consumers c WHERE c.name = p_consumer;
  IF v_max IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: consumer' USING ERRCODE = '22023';
  END IF;
  IF cardinality(v_ids) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipts' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.event_receipts r WHERE r.id = ANY (v_ids) ORDER BY r.id FOR UPDATE;
  SELECT count(*) INTO v_stuck FROM public.event_receipts r
   WHERE r.id = ANY (v_ids) AND r.consumer = p_consumer AND r.done_at IS NULL AND r.attempts >= v_max AND r.lease_until <= clock_timestamp();
  -- all of them or none: one that is done, still being tried or of another consumer means the list was wrong
  IF v_stuck <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_stuck' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.ops_receipt_retries (receipt_id, consumer, event_id, attempts, operator_name, os_user, db_user, reason)
  SELECT r.id, r.consumer, r.event_id, r.attempts, btrim(p_operator), p_os_user, session_user, btrim(p_reason) FROM public.event_receipts r WHERE r.id = ANY (v_ids) ORDER BY r.id;
  UPDATE public.event_receipts r SET attempts = 0, claimed_by = NULL, lease_until = '-infinity' WHERE r.id = ANY (v_ids);
  RETURN v_stuck;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.event_receipts_retry(text, uuid[], text, text, text) FROM PUBLIC;
