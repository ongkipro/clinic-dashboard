-- 0562_accountant_file: wmoney (MF-9)
-- MF-9, R3 rights and exports, REVIEW_REQUIRED. Expand-only. Berkas Akuntan: the number the clinic's own bookkeeper gives an account (Owner, Finance), kept as rows that are only
-- added to, the last one counts. One download that holds many files counts as one for RATE-5: export_allowance counts the transactions that exported, not the audit rows.
CREATE TABLE public.ledger_account_numbers (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  account_id uuid NOT NULL,
  number text,
  set_by uuid NOT NULL,
  set_as text NOT NULL,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT ledger_account_numbers_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT ledger_account_numbers_check CHECK ((number IS NULL OR number ~ '^[0-9A-Za-z][0-9A-Za-z.-]{0,19}$') AND set_as IN ('owner','finance'))
);--> statement-breakpoint
ALTER TABLE public.ledger_account_numbers ADD CONSTRAINT ledger_account_numbers_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.ledger_account_numbers ADD CONSTRAINT ledger_account_numbers_account_fk FOREIGN KEY (tenant_id, account_id) REFERENCES public.ledger_accounts(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.ledger_account_numbers ADD CONSTRAINT ledger_account_numbers_set_by_fk FOREIGN KEY (tenant_id, set_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE INDEX ledger_account_numbers_account_idx ON public.ledger_account_numbers (tenant_id, account_id, created_at DESC, id DESC);--> statement-breakpoint
ALTER TABLE public.ledger_account_numbers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY ledger_account_numbers_read ON public.ledger_account_numbers FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.app_acting_role() IN ('owner','finance','auditor'));--> statement-breakpoint
GRANT SELECT ON public.ledger_account_numbers TO clinic_app;--> statement-breakpoint
CREATE POLICY ledger_account_numbers_operator_read ON public.ledger_account_numbers FOR SELECT TO clinic_operator USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.ledger_account_numbers', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.ledger_account_numbers TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER ledger_account_numbers_append_only BEFORE UPDATE OR DELETE ON public.ledger_account_numbers FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.ledger_account_numbers ENABLE ALWAYS TRIGGER ledger_account_numbers_append_only;--> statement-breakpoint
CREATE TRIGGER ledger_account_numbers_no_truncate BEFORE TRUNCATE ON public.ledger_account_numbers FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.ledger_account_numbers ENABLE ALWAYS TRIGGER ledger_account_numbers_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.ledger_account_numbers', 'tenant-shared', 'accounting', '{owner,finance,auditor}', 'ledger_account_numbers_set', 'none (clinic data)');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.ledger_account_numbers', 'config');--> statement-breakpoint
CREATE FUNCTION public.ledger_account_numbers_get(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance','auditor']);
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  -- used: the account has a journal line booked in the period, so its number is needed there
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('key', c.key, 'label', c.label, 'class', c.class,
            'number', (SELECT n.number FROM public.ledger_account_numbers n WHERE n.tenant_id = c.tenant_id AND n.account_id = c.id ORDER BY n.created_at DESC, n.id DESC LIMIT 1),
            'used', EXISTS (SELECT 1 FROM public.journal_lines l JOIN public.journal_entries e ON e.tenant_id = l.tenant_id AND e.id = l.entry_id
                             WHERE l.tenant_id = c.tenant_id AND l.account_id = c.id AND public.ledger_booked_date(e.business_date, e.period, e.original_period) BETWEEN p_from AND p_to))
            ORDER BY array_position(ARRAY['asset','liability','equity','revenue','expense'], c.class), c.label, c.key)
          FROM public.ledger_accounts c WHERE c.tenant_id = a.tenant_id), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_account_numbers_get(date, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ledger_account_numbers_get(date, date) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.ledger_account_numbers_set(p jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance']);
  n integer;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(p)) > 300
     OR EXISTS (SELECT 1 FROM jsonb_each(p) x WHERE jsonb_typeof(x.value) NOT IN ('string','null') OR jsonb_typeof(x.value) = 'string' AND (x.value #>> '{}') !~ '^[0-9A-Za-z][0-9A-Za-z.-]{0,19}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: account_number' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p) k WHERE NOT EXISTS (SELECT 1 FROM public.ledger_accounts c WHERE c.tenant_id = a.tenant_id AND c.key = k)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: account not found' USING ERRCODE = 'P0002';
  END IF;
  -- only what changes is written down
  INSERT INTO public.ledger_account_numbers (tenant_id, account_id, number, set_by, set_as)
  SELECT a.tenant_id, c.id, x.value #>> '{}', a.staff_id, a.role FROM jsonb_each(p) x JOIN public.ledger_accounts c ON c.tenant_id = a.tenant_id AND c.key = x.key
   WHERE (x.value #>> '{}') IS DISTINCT FROM (SELECT n.number FROM public.ledger_account_numbers n WHERE n.tenant_id = c.tenant_id AND n.account_id = c.id ORDER BY n.created_at DESC, n.id DESC LIMIT 1);
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN
    PERFORM public.audit_append('settings_change', 'journal', NULL, 'success', 'ledger_account_numbers_set');
  END IF;
  RETURN n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_account_numbers_set(jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ledger_account_numbers_set(jsonb) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.export_allowance() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  PERFORM pg_advisory_xact_lock(hashtextextended('export_allowance:' || a.tenant_id::text || ':' || a.staff_id::text, 0));
  -- MF-9: the files of one download are written in one transaction, so they are one export (xmin is the transaction that wrote the audit row)
  IF (SELECT count(DISTINCT e.xmin::text) FROM public.audit_events e
       WHERE e.tenant_id = a.tenant_id AND e.at > clock_timestamp() - interval '5 minutes' AND e.staff_id = a.staff_id
         AND e.action = 'export' AND e.outcome = 'success'
         AND e.object_kind IN ('report','journal','subledger','coretax','payout_batch','tenant_export')) >= 5 THEN
    RAISE EXCEPTION 'ERR_RATE_LIMITED: exports' USING ERRCODE = '54000';
  END IF;
END
$$;
