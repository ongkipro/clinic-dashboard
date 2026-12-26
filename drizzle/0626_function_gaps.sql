-- funcgaps (R3: rights and money reading). REVIEW_REQUIRED.
-- Three small readers for the app; no table, no body of another function changes. Each checks role, branch and clinic itself.

-- What the books still miss up to a day. `waiting` is ledger_waiting as it is, over all branches. `stuck`: of those, the ones that used all their tries, so
-- events_claim never takes them again (the condition of event_receipts_retry, 0463); one whose last try still runs is not stuck.
CREATE FUNCTION public.ledger_behind(p_through date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_reader(ARRAY['owner','finance','auditor']);
  v_stuck jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(r.event_id ORDER BY r.event_id), '[]'::jsonb) INTO v_stuck
    FROM public.event_receipts r
    JOIN public.event_consumers c ON c.name = r.consumer
    JOIN public.domain_events e ON e.tenant_id = r.tenant_id AND e.id = r.event_id
   WHERE r.tenant_id = a.tenant_id AND r.consumer = 'ledger.posting' AND r.done_at IS NULL
     AND r.attempts >= c.max_attempts AND r.lease_until <= clock_timestamp()
     AND (p_through IS NULL OR public.tax_local_date(e.tenant_id, e.occurred_at, e.branch_id) <= p_through OR public.ledger_event_day(e.tenant_id, e.id) <= p_through); -- as ledger_waiting
  RETURN jsonb_build_object('waiting', public.ledger_waiting(a.tenant_id, p_through), 'stuck', jsonb_array_length(v_stuck), 'stuck_events', v_stuck);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_behind(date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ledger_behind(date) TO clinic_app;--> statement-breakpoint

-- What a stock notice is about, by the id of the notice: who may see the notice (notifications_read) may read the name and the batch behind it, nobody else. The
-- branch stands on the notice. No quantity, no price. Asked by notice and not by alert, so the right and the lookup are both the notice's own row.
CREATE FUNCTION public.stock_notice_things(p_notices uuid[]) RETURNS TABLE (id uuid, name text, batch_no text, expiry date)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF p_notices IS NULL OR cardinality(p_notices) > 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: notices' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT n.id, lb.name, b.batch_no, b.expiry
    FROM public.notifications n
    JOIN public.stock_alerts x ON x.tenant_id = n.tenant_id AND x.id = n.subject_id
    JOIN public.stock_items i ON i.tenant_id = x.tenant_id AND i.id = x.item_id
    CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
    LEFT JOIN public.stock_batches b ON b.tenant_id = x.tenant_id AND b.id = x.batch_id
   WHERE n.tenant_id = a.tenant_id AND n.id = ANY (p_notices) AND n.subject_kind = 'stock_alert'
     AND public.notification_visible(n.recipient_role, n.recipient_staff_id, n.branch_id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_notice_things(uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_notice_things(uuid[]) TO clinic_app;--> statement-breakpoint

-- Why the patient came, for the examination sheet: the words of the doctor's list (visit_booked_names and the purpose of a walk-in, 0583), with the rights of
-- exam_sheet. The sheet itself is the audited read.
CREATE FUNCTION public.visit_came_for(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR NOT a.role IN ('doctor','facility_head','records_officer') OR v.branch_id IS DISTINCT FROM a.branch_id
     OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('service', public.visit_booked_names(v.tenant_id, v.id), 'purpose', v.purpose);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_came_for(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_came_for(uuid) TO clinic_app;
