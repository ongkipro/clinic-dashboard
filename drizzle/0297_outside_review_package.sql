-- 0297_outside_review_package: r-package. Outside review of the packages and the merge undo (REVIEW-r-package.md). Same signatures, bodies only.
-- An undo gave the money of a cancelled or refunded purchase to who bought, not to who paid; what the owner had put back after another undo of the same record was not
-- counted, nor what that undo said was somebody else's; the stamp did not see that a record had changed owner.
CREATE OR REPLACE FUNCTION public.patient_merge_outcome(m patient_merges, p_choices jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  own bigint := coalesce((SELECT b.balance_after FROM public.balance_entries b JOIN public.balance_accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
                           WHERE b.tenant_id = m.tenant_id AND a.patient_id = m.survivor_id AND b.created_at <= m.merged_at ORDER BY b.seq DESC LIMIT 1), 0);
  second bigint := 0;
  third bigint := 0; -- of somebody else who was in this record too: what another undo said was theirs
  owed bigint := 0; -- above 0: the kept person used the second person's money; below 0: the other way round
  lent jsonb := '{}'; -- owed, per purchase
  put bigint := 0; -- what the owner put back after another undo of this record, not yet used up below
  used bigint;
  who text;
  k text;
  v bigint;
  e record;
BEGIN
  FOR e IN SELECT i.*, i.kind = 'merge_undo_out' OR EXISTS (SELECT 1 FROM public.patient_merge_moves mv JOIN public.patient_merges o ON o.tenant_id = mv.tenant_id AND o.id = mv.merge_id
                                  WHERE mv.tenant_id = m.tenant_id AND mv.role = 'source' AND mv.object_kind = i.root_kind AND mv.object_id = i.root_id
                                    AND o.survivor_id = m.survivor_id AND o.merged_id <> m.merged_id) AS other,
                  i.kind = 'merge_restore' AND EXISTS (SELECT 1 FROM public.patient_merge_shortages s JOIN public.patient_merges o ON o.tenant_id = s.tenant_id AND o.id = s.merge_id
                                  WHERE s.tenant_id = m.tenant_id AND s.id = i.root_id AND o.survivor_id = m.survivor_id AND o.merged_id <> m.merged_id) AS put_back
             FROM public.patient_merge_items(m, p_choices) i WHERE i.item = 'balance_entry' ORDER BY i.seq LOOP
    who := CASE WHEN e.person = 'survivor' AND e.other THEN 'third' ELSE e.person END;
    k := coalesce(e.root_id::text, '');
    IF e.amount > 0 THEN
      v := e.amount;
      IF e.put_back AND who = 'survivor' THEN -- it made good a use that also emptied the second person's money: hers first
        used := least(v, greatest(owed, 0));
        second := second + used; owed := owed - used; v := v - used; put := put + v;
      ELSIF (lent ->> k)::bigint > 0 THEN -- a purchase undone: the money goes back to whose money paid it
        used := least(v, (lent ->> k)::bigint, greatest(owed, 0));
        second := second + used; owed := owed - used; v := v - used; lent := lent || jsonb_build_object(k, (lent ->> k)::bigint - used);
      ELSIF (lent ->> k)::bigint < 0 THEN
        used := least(v, -(lent ->> k)::bigint, greatest(-owed, 0));
        own := own + used; owed := owed + used; v := v - used; lent := lent || jsonb_build_object(k, (lent ->> k)::bigint + used);
      END IF;
      IF who = 'merged' THEN second := second + v; ELSIF who = 'third' THEN third := third + v; ELSE own := own + v; END IF;
    ELSIF who = 'merged' THEN
      v := -e.amount;
      used := least(second, v); second := second - used; v := v - used;
      used := least(own, v); own := own - used; owed := owed - used; third := third - (v - used);
      lent := lent || jsonb_build_object(k, coalesce((lent ->> k)::bigint, 0) - used);
    ELSE
      v := -e.amount;
      IF who = 'third' THEN
        used := least(third, v); third := third - used; v := v - used;
        used := least(own, v); own := own - used; v := v - used;
      ELSE
        used := least(own, v); own := own - used; v := v - used;
        used := least(third, v); third := third - used; v := v - used;
      END IF;
      second := second - v; owed := owed + v;
      lent := lent || jsonb_build_object(k, coalesce((lent ->> k)::bigint, 0) + v);
    END IF;
  END LOOP;
  owed := owed + coalesce((SELECT sum(CASE WHEN i.owner_person = 'merged' THEN i.amount ELSE -i.amount END) FROM public.patient_merge_items(m, p_choices) i
                            WHERE i.item = 'package_session' AND i.kind <> 'reserved' AND i.person <> i.owner_person), 0);
  used := greatest(0, least(owed, put, own)); -- the same for a session of hers
  second := second + used; own := own - used; owed := owed - used;
  RETURN jsonb_build_object('moved', second, 'left', own + third, 'short', abs(owed), 'short_person', CASE WHEN owed > 0 THEN 'merged' WHEN owed < 0 THEN 'survivor' END,
    'stamp', (SELECT md5(coalesce(string_agg(concat_ws('/', i.item, i.item_id, i.kind, i.amount, i.root_kind, i.root_id, i.person, i.asked, i.owner_person), ',' ORDER BY i.item, i.item_id), '')) FROM public.patient_merge_items(m, '[]'::jsonb) i));
END
$function$;
--> statement-breakpoint
-- A session settled by an earlier undo of the same two people counted again after a second wrong merge.
CREATE OR REPLACE FUNCTION public.patient_merge_items(m patient_merges, p_choices jsonb)
 RETURNS TABLE(item text, item_id uuid, seq bigint, kind text, amount bigint, root_kind text, root_id uuid, root_day timestamp with time zone, root_branch uuid, person text, asked boolean, owner_person text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH x AS (
    SELECT 'balance_entry' AS item, b.id AS item_id, b.seq, b.kind, b.amount, CASE WHEN b.payment_id IS NOT NULL THEN 'payment' ELSE b.source_kind END AS sk,
           coalesce(b.payment_id, b.source_id) AS sid, NULL::uuid AS package_id
      FROM public.balance_entries b JOIN public.balance_accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
     WHERE b.tenant_id = m.tenant_id AND a.patient_id = m.survivor_id AND b.created_at > m.merged_at
    UNION ALL
    SELECT 'package', p.id, NULL, p.state, p.price, 'package', p.id, NULL FROM public.packages p
     WHERE p.tenant_id = m.tenant_id AND p.patient_id = m.survivor_id AND p.created_at > m.merged_at
    UNION ALL
    SELECT 'booking_deposit', d.id, NULL, d.state, d.amount, 'booking_deposit', d.id, NULL FROM public.booking_deposits d
     WHERE d.tenant_id = m.tenant_id AND d.patient_id = m.survivor_id AND d.received_at > m.merged_at AND d.state = 'held'
    UNION ALL
    SELECT 'receivable', r.id, NULL, r.state, r.amount - r.collected_amount - r.written_off_amount, 'receivable', r.id, NULL FROM public.receivables r
     WHERE r.tenant_id = m.tenant_id AND r.patient_id = m.survivor_id AND r.created_at > m.merged_at AND r.state = 'open'
    UNION ALL
    SELECT 'refund', f.id, NULL, f.state, f.amount, 'refund', f.id, NULL FROM public.refunds f
     WHERE f.tenant_id = m.tenant_id AND f.patient_id = m.survivor_id AND f.requested_at > m.merged_at AND f.state IN ('requested','approved')
    UNION ALL
    -- a session of either person's package, used since the merge or set aside for a visit now ('started': its treatment runs); one shared on purpose does not count
    SELECT 'package_session', s.id, NULL, CASE WHEN s.state = 'reserved' AND s.reserved_execution_id IS NOT NULL THEN 'started' ELSE s.state END, s.allocated_value, 'visit', s.reserved_visit_id, s.package_id
      FROM public.package_sessions s JOIN public.packages p ON p.tenant_id = s.tenant_id AND p.id = s.package_id
     WHERE s.tenant_id = m.tenant_id AND p.patient_id IN (m.survivor_id, m.merged_id) AND (s.state = 'redeemed' AND s.redeemed_at > m.merged_at OR s.state = 'reserved')
       AND NOT ((s.state = 'redeemed' OR s.reserved_execution_id IS NOT NULL) AND EXISTS (SELECT 1 FROM public.patient_merge_moves mv JOIN public.patient_merges o ON o.tenant_id = mv.tenant_id AND o.id = mv.merge_id
                  WHERE mv.tenant_id = s.tenant_id AND mv.role = 'used' AND mv.object_kind = 'package_session' AND mv.object_id = s.id
                    AND o.survivor_id IN (m.survivor_id, m.merged_id) AND o.merged_id IN (m.survivor_id, m.merged_id)))
       AND NOT EXISTS (SELECT 1 FROM public.package_beneficiaries bn WHERE bn.tenant_id = s.tenant_id AND bn.package_id = s.package_id AND bn.patient_id IN (m.survivor_id, m.merged_id)
                          AND bn.granted_at <= coalesce(s.redeemed_at, clock_timestamp()) AND (bn.removed_at IS NULL OR bn.removed_at > coalesce(s.redeemed_at, clock_timestamp()))))
  SELECT x.item, x.item_id, x.seq, x.kind, x.amount, r.kind, r.id, r.day, r.branch, w.person, w.asked,
         CASE WHEN x.package_id IS NOT NULL THEN (SELECT o.person FROM public.patient_merge_root(m.tenant_id, 'package', x.package_id) q
                                                    CROSS JOIN LATERAL public.patient_merge_person(m, q.kind, q.id, q.patient, q.made_at, p_choices) o) END
    FROM x CROSS JOIN LATERAL public.patient_merge_root(m.tenant_id, x.sk, x.sid) r
    CROSS JOIN LATERAL public.patient_merge_person(m, r.kind, r.id, r.patient, r.made_at, p_choices) w
$function$;
--> statement-breakpoint
-- What the owner put back belongs to the person it was for; the request to pay out a DP the clinic owes follows the booking of that DP, as its money does.
CREATE OR REPLACE FUNCTION public.patient_merge_root(p_tenant uuid, p_kind text, p_id uuid, OUT kind text, OUT id uuid, OUT patient uuid, OUT made_at timestamp with time zone, OUT day timestamp with time zone, OUT branch uuid)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  k text := p_kind;
  i uuid := p_id;
  r record;
BEGIN
  FOR step IN 1..8 LOOP
    CASE k
      WHEN 'payment' THEN
        SELECT y.invoice_id, al.booking_deposit_id, al.receivable_id INTO r FROM public.payments y
          LEFT JOIN LATERAL (SELECT x.booking_deposit_id, x.receivable_id FROM public.payment_allocations x WHERE x.tenant_id = y.tenant_id AND x.payment_id = y.id
                              ORDER BY x.booking_deposit_id NULLS LAST, x.receivable_id NULLS LAST LIMIT 1) al ON true
         WHERE y.tenant_id = p_tenant AND y.id = i;
        IF r.invoice_id IS NOT NULL THEN k := 'invoice'; i := r.invoice_id;
        ELSIF r.booking_deposit_id IS NOT NULL THEN k := 'booking_deposit'; i := r.booking_deposit_id;
        ELSE k := 'receivable'; i := r.receivable_id; END IF;
      WHEN 'treatment_execution' THEN
        SELECT 'visit', e.visit_id INTO k, i FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.id = i;
      WHEN 'package_session' THEN
        SELECT 'package', s.package_id INTO k, i FROM public.package_sessions s WHERE s.tenant_id = p_tenant AND s.id = i;
      WHEN 'package_substitution' THEN
        SELECT 'package', u.package_id INTO k, i FROM public.package_substitutions u WHERE u.tenant_id = p_tenant AND u.id = i;
      WHEN 'package' THEN
        SELECT pk.* INTO r FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.id = i;
        IF r.restored_from_id IS NOT NULL THEN i := r.restored_from_id;
        ELSIF r.invoice_id IS NOT NULL THEN k := 'invoice'; i := r.invoice_id;
        ELSE kind := k; id := r.id; patient := r.patient_id; made_at := r.created_at; day := r.created_at; branch := r.sold_branch_id; RETURN; END IF;
      WHEN 'refund' THEN
        SELECT x.* INTO r FROM public.refunds x WHERE x.tenant_id = p_tenant AND x.id = i;
        IF r.invoice_id IS NOT NULL THEN k := 'invoice'; i := r.invoice_id;
        ELSIF EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = p_tenant AND c.refund_id = r.id) THEN
          SELECT 'booking_deposit', c.deposit_id INTO k, i FROM public.deposit_claims c WHERE c.tenant_id = p_tenant AND c.refund_id = r.id LIMIT 1;
        ELSE kind := k; id := r.id; patient := r.patient_id; made_at := r.requested_at; day := r.requested_at; branch := r.branch_id; RETURN; END IF;
      WHEN 'receivable' THEN
        SELECT x.* INTO r FROM public.receivables x WHERE x.tenant_id = p_tenant AND x.id = i;
        IF r.visit_id IS NOT NULL THEN k := 'visit'; i := r.visit_id;
        ELSE kind := k; id := r.id; patient := r.patient_id; made_at := r.created_at; day := r.created_at; branch := r.branch_id; RETURN; END IF;
      WHEN 'booking_deposit' THEN
        SELECT x.* INTO r FROM public.booking_deposits x WHERE x.tenant_id = p_tenant AND x.id = i;
        IF r.appointment_id IS NOT NULL THEN k := 'appointment'; i := r.appointment_id;
        ELSE kind := k; id := r.id; patient := r.patient_id; made_at := r.received_at; day := r.received_at; branch := r.branch_id; RETURN; END IF;
      WHEN 'invoice' THEN
        SELECT x.* INTO r FROM public.invoices x WHERE x.tenant_id = p_tenant AND x.id = i;
        IF r.visit_id IS NOT NULL THEN k := 'visit'; i := r.visit_id;
        ELSE kind := k; id := r.id; patient := r.patient_id; made_at := r.created_at; day := r.created_at; branch := r.branch_id; RETURN; END IF;
      WHEN 'visit' THEN
        SELECT x.* INTO r FROM public.visits x WHERE x.tenant_id = p_tenant AND x.id = i;
        IF r.appointment_id IS NOT NULL THEN k := 'appointment'; i := r.appointment_id;
        ELSE kind := k; id := r.id; patient := r.patient_id; made_at := r.created_at; day := r.checked_in_at; branch := r.branch_id; RETURN; END IF;
      WHEN 'appointment' THEN
        SELECT x.* INTO r FROM public.appointments x WHERE x.tenant_id = p_tenant AND x.id = i;
        kind := k; id := r.id; patient := r.patient_id; made_at := r.created_at; day := r.starts_at; branch := r.branch_id; RETURN;
      WHEN 'balance_top_up' THEN
        SELECT x.* INTO r FROM public.balance_top_ups x WHERE x.tenant_id = p_tenant AND x.id = i;
        kind := k; id := r.id; patient := r.patient_id; made_at := r.received_at; day := r.received_at; branch := r.branch_id; RETURN;
      WHEN 'patient_merge_shortage' THEN -- made_at stays empty: whose it is was decided, nobody is asked
        SELECT x.* INTO r FROM public.patient_merge_shortages x WHERE x.tenant_id = p_tenant AND x.id = i;
        kind := k; id := r.id; patient := r.patient_id; day := r.decided_at; branch := r.branch_id; RETURN;
      ELSE
        RETURN; -- an import or another merge: never the second person's
    END CASE;
  END LOOP;
END
$function$;
--> statement-breakpoint
-- Two people in one record: while the owner still has the shortage of the first undo open, a second one for the same use would be paid twice.
CREATE OR REPLACE FUNCTION public.patient_unmerge_do(p_merge uuid, p_reason text, p_choices jsonb, p_stamp text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.patient_merge_actor();
  m public.patient_merges;
  o jsonb;
  v_items jsonb;
  v_ids uuid[];
  v_moved bigint;
  v_short bigint;
  v_id uuid;
  v_approval uuid;
  b record;
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 10 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_choices) IS DISTINCT FROM 'array' OR jsonb_array_length(p_choices) > 1000
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_choices) x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object' OR x - 'kind' - 'id' <> '{}'::jsonb
                  OR coalesce(x ->> 'kind', '') !~ '^[a-z_]{3,40}$' OR coalesce(x ->> 'id', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: choices' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO m FROM public.patient_merges WHERE tenant_id = a.tenant_id AND id = p_merge FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: merge not found' USING ERRCODE = 'P0002';
  END IF;
  IF m.undone_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_undone' USING ERRCODE = '55000';
  END IF;
  o := public.patient_merge_outcome(m, p_choices);
  IF p_stamp IS NOT NULL AND p_stamp <> o ->> 'stamp' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: money_changed' USING ERRCODE = '55000';
  END IF;
  IF (o ->> 'short')::bigint > 0 AND EXISTS (SELECT 1 FROM public.patient_merge_shortages s JOIN public.patient_merges x ON x.tenant_id = s.tenant_id AND x.id = s.merge_id
              WHERE s.tenant_id = m.tenant_id AND s.state = 'open' AND s.patient_id = m.survivor_id AND x.survivor_id = m.survivor_id AND x.merged_id <> m.merged_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: shortage_waiting' USING ERRCODE = '55000';
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(i)), '[]'::jsonb) INTO v_items FROM public.patient_merge_items(m, p_choices) i;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_choices) x
              WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_items) i WHERE (i ->> 'asked')::boolean AND i ->> 'root_kind' = x ->> 'kind' AND i ->> 'root_id' = x ->> 'id')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: choices' USING ERRCODE = '22023';
  END IF;
  UPDATE public.patient_merges SET undone_at = clock_timestamp(), undone_by = a.staff_id, undone_as = a.role, undo_reason = btrim(p_reason)
   WHERE tenant_id = m.tenant_id AND id = m.id;
  PERFORM public.audit_append('settings_change', 'patient', m.survivor_id, 'success', 'patient_unmerged', NULL, m.id);
  PERFORM public.audit_append('settings_change', 'patient', m.merged_id, 'success', 'patient_unmerged', NULL, m.id);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (a.branch_id, 'PatientUnmerged', 'patient_merge', m.id, jsonb_build_object('merge_id', m.id, 'survivor_id', m.survivor_id, 'merged_id', m.merged_id));

  -- what the officer said, the objects that change patient (instalments follow their package or bill), and the sessions one used of the other
  INSERT INTO public.patient_merge_moves (tenant_id, merge_id, role, object_kind, object_id, amount, moved_by, moved_as)
  SELECT DISTINCT m.tenant_id, m.id, 'source', x ->> 'kind', (x ->> 'id')::uuid, NULL::bigint, a.staff_id, a.role FROM jsonb_array_elements(p_choices) x;
  INSERT INTO public.patient_merge_moves (tenant_id, merge_id, role, object_kind, object_id, amount, moved_by, moved_as)
  SELECT m.tenant_id, m.id, CASE WHEN i ->> 'item' = 'package_session' THEN 'used' ELSE 'moved' END, i ->> 'item', (i ->> 'item_id')::uuid, (i ->> 'amount')::bigint, a.staff_id, a.role
    FROM jsonb_array_elements(v_items) i
   WHERE i ->> 'item' IN ('package','booking_deposit','receivable','refund') AND i ->> 'person' = 'merged' OR i ->> 'item' = 'package_session' AND i ->> 'kind' <> 'reserved' AND i ->> 'person' <> i ->> 'owner_person';
  INSERT INTO public.patient_merge_moves (tenant_id, merge_id, role, object_kind, object_id, moved_by, moved_as)
  SELECT s.tenant_id, m.id, 'moved', 'instalment_schedule', s.id, a.staff_id, a.role FROM public.instalment_schedules s
   WHERE s.tenant_id = m.tenant_id AND s.patient_id = m.survivor_id AND EXISTS (SELECT 1 FROM public.patient_merge_moves mv WHERE mv.tenant_id = m.tenant_id AND mv.merge_id = m.id AND mv.role = 'moved'
         AND (mv.object_kind = 'package' AND mv.object_id = s.package_id OR mv.object_kind = 'receivable' AND mv.object_id = s.receivable_id));
  -- the bill of a package goes with it: it holds only that sale (packages_guard), and the next instalment is paid by its patient
  INSERT INTO public.patient_merge_moves (tenant_id, merge_id, role, object_kind, object_id, moved_by, moved_as)
  SELECT v.tenant_id, m.id, 'moved', 'invoice', v.id, a.staff_id, a.role FROM public.invoices v
   WHERE v.tenant_id = m.tenant_id AND v.patient_id = m.survivor_id AND v.visit_id IS NULL
     AND EXISTS (SELECT 1 FROM public.packages p JOIN public.patient_merge_moves mv ON mv.tenant_id = p.tenant_id AND mv.object_id = p.id
                  WHERE p.tenant_id = v.tenant_id AND p.invoice_id = v.id AND mv.merge_id = m.id AND mv.role = 'moved' AND mv.object_kind = 'package');
  SELECT array_agg(mv.object_id) INTO v_ids FROM public.patient_merge_moves mv WHERE mv.tenant_id = m.tenant_id AND mv.merge_id = m.id AND mv.role = 'moved';
  UPDATE public.packages SET patient_id = m.merged_id WHERE tenant_id = m.tenant_id AND id = ANY (v_ids);
  UPDATE public.invoices SET patient_id = m.merged_id WHERE tenant_id = m.tenant_id AND id = ANY (v_ids);
  UPDATE public.booking_deposits SET patient_id = m.merged_id WHERE tenant_id = m.tenant_id AND id = ANY (v_ids);
  UPDATE public.receivables SET patient_id = m.merged_id WHERE tenant_id = m.tenant_id AND id = ANY (v_ids);
  UPDATE public.refunds SET patient_id = m.merged_id WHERE tenant_id = m.tenant_id AND id = ANY (v_ids);
  UPDATE public.instalment_schedules SET patient_id = m.merged_id WHERE tenant_id = m.tenant_id AND id = ANY (v_ids);
  -- a session set aside for a visit of the other person goes back to its package
  FOR b IN SELECT s AS session, (i ->> 'root_branch')::uuid AS branch_id FROM jsonb_array_elements(v_items) i
             JOIN public.package_sessions s ON s.tenant_id = m.tenant_id AND s.id = (i ->> 'item_id')::uuid
            WHERE i ->> 'item' = 'package_session' AND i ->> 'kind' = 'reserved' AND i ->> 'person' <> i ->> 'owner_person' ORDER BY s.package_id, s.seq LOOP
    PERFORM public.package_session_back(b.session, a.staff_id, a.role, b.branch_id, 'merge_undone');
  END LOOP;

  v_moved := (o ->> 'moved')::bigint;
  IF v_moved > 0 THEN
    FOR b IN SELECT n.* FROM public.balance_next_branches(m.tenant_id, m.survivor_id, v_moved) n LOOP
      PERFORM public.balance_post(m.tenant_id, m.survivor_id, b.branch_id, 'merge_undo_out', -b.amount, jsonb_build_object('source_kind', 'patient_merge', 'source_id', m.id),
                                  'merge_out:' || m.id::text || ':' || b.branch_id::text, a.staff_id, a.role);
      PERFORM public.balance_post(m.tenant_id, m.merged_id, b.branch_id, 'merge_undo_in', b.amount, jsonb_build_object('source_kind', 'patient_merge', 'source_id', m.id),
                                  'merge_in:' || m.id::text || ':' || b.branch_id::text, a.staff_id, a.role);
    END LOOP;
  END IF;
  IF v_moved > 0 OR v_ids IS NOT NULL THEN
    PERFORM public.audit_append('money_correction', 'patient', m.merged_id, 'success', 'patient_unmerge_money', NULL, m.id);
  END IF;
  v_short := (o ->> 'short')::bigint;
  IF v_short > 0 THEN
    v_id := public.uuid_generate_v7();
    v_approval := public.approval_request('merge_shortage', 'patient_merge_shortage', v_id, btrim(p_reason), a.branch_id, v_short);
    INSERT INTO public.patient_merge_shortages (id, tenant_id, branch_id, merge_id, patient_id, amount, approval_id)
    VALUES (v_id, m.tenant_id, a.branch_id, m.id, CASE WHEN o ->> 'short_person' = 'merged' THEN m.merged_id ELSE m.survivor_id END, v_short, v_approval);
  END IF;
  RETURN jsonb_build_object('merge_id', m.id, 'moved', v_moved, 'short', v_short);
END
$function$;
--> statement-breakpoint
-- Money held for a waiting payout of a DP (balance_post refuses to spend it) was offered for the restore.
CREATE OR REPLACE FUNCTION public.package_restorable(pk packages, OUT ids uuid[], OUT sessions integer, OUT value bigint, OUT closed_sessions integer, OUT taxed boolean)
 RETURNS record
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT coalesce(array_agg(x.id ORDER BY x.seq) FILTER (WHERE x.upto <= x.budget), '{}'), (count(*) FILTER (WHERE x.upto <= x.budget))::integer,
         coalesce(sum(x.allocated_value) FILTER (WHERE x.upto <= x.budget), 0)::bigint, count(*)::integer, coalesce(bool_or(x.vat_amount > 0), false)
    FROM (SELECT s.id, s.seq, s.allocated_value, s.vat_amount, sum(s.allocated_value) OVER (ORDER BY s.seq) AS upto,
                 least(coalesce(pk.paid_unused_moved, 0), public.balance_of(pk.tenant_id, public.patient_canonical(pk.tenant_id, pk.patient_id))
                   - coalesce((SELECT sum(r.amount) FROM public.deposit_claims c JOIN public.refunds r ON r.tenant_id = c.tenant_id AND r.id = c.refund_id
                                WHERE c.tenant_id = pk.tenant_id AND r.patient_id = public.patient_canonical(pk.tenant_id, pk.patient_id) AND r.state IN ('requested','approved')), 0)) AS budget
            FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'closed') x
$function$;
--> statement-breakpoint
-- A package extended while the scan waited for the lock was closed all the same.
CREATE OR REPLACE FUNCTION public.package_expiry_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL::date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET lock_timeout TO '15s'
AS $function$
DECLARE
  c record;
  pk public.packages;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the expiry scan runs unbound' USING ERRCODE = '42501';
  END IF;
  FOR c IN SELECT x.tenant_id, x.id, coalesce((p_today + 1)::timestamp AT TIME ZONE b.timezone, clock_timestamp()) AS due FROM public.packages x JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.sold_branch_id
            WHERE x.tenant_id = p_tenant AND x.state = 'active'
              AND x.validity_end <= coalesce((p_today + 1)::timestamp AT TIME ZONE b.timezone, clock_timestamp())
              AND public.package_ends_at(x) <= coalesce((p_today + 1)::timestamp AT TIME ZONE b.timezone, clock_timestamp()) -- the last day is over
            ORDER BY x.tenant_id, x.validity_end, x.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || c.tenant_id::text, 0));
    SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = c.tenant_id AND x.id = c.id FOR UPDATE;
    CONTINUE WHEN pk.state <> 'active' OR public.package_ends_at(pk) > c.due -- extended while this waited
      OR EXISTS (SELECT 1 FROM public.package_sessions s JOIN public.treatment_executions e ON e.tenant_id = s.tenant_id AND e.id = s.reserved_execution_id
                  WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND e.state IN ('started','paused'))
      -- a session reserved on a visit that opened in time keeps the package until that visit closes
      OR EXISTS (SELECT 1 FROM public.package_sessions s JOIN public.visits v ON v.tenant_id = s.tenant_id AND v.id = s.reserved_visit_id
                  WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'reserved' AND v.closed_at IS NULL AND v.checked_in_at < public.package_ends_at(pk));
    PERFORM public.package_close_do(pk, 'expired', 'validity_end', pk.created_by, pk.created_as, clock_timestamp());
    PERFORM public.package_audit_service(pk.tenant_id, 'money_correction', 'package', pk.id, 'success', 'package_expired');
    v_n := v_n + 1;
  END LOOP;
  -- 0225: the manager of the selling branch hears once that a package with unused sessions ends within 14 days (again after an extension)
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
  SELECT w.tenant_id, 'package_ending', 'manager', w.sold_branch_id, 'package', w.id
    FROM public.packages w JOIN public.branches b ON b.tenant_id = w.tenant_id AND b.id = w.sold_branch_id
    JOIN public.tenants_registry t ON t.id = w.tenant_id AND t.lifecycle_state IN ('onboarding','live','suspended')
   WHERE w.tenant_id = p_tenant AND w.state = 'active' AND w.validity_end < coalesce((p_today + 1)::timestamp AT TIME ZONE b.timezone, clock_timestamp()) + interval '16 days'
     AND public.package_last_day(w) BETWEEN coalesce(p_today, (clock_timestamp() AT TIME ZONE b.timezone)::date) AND coalesce(p_today, (clock_timestamp() AT TIME ZONE b.timezone)::date) + 14
     AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = w.tenant_id AND s.package_id = w.id AND s.state IN ('available','reserved'))
     AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.tenant_id = w.tenant_id AND n.type = 'package_ending' AND n.subject_id = w.id
                        AND n.created_at > coalesce((SELECT max(x.created_at) FROM public.package_extensions x WHERE x.tenant_id = w.tenant_id AND x.package_id = w.id AND x.kind <> 'restore'), '-infinity'));
  RETURN v_n;
END
$function$;
--> statement-breakpoint
-- Somebody whose work here ended keeps the rows of role and branch: the notice went to that person and nobody else heard.
CREATE OR REPLACE FUNCTION public.package_session_reversal_tell()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  e public.treatment_executions;
  v_staff uuid;
BEGIN
  IF NEW.state = 'confirmed' THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
    VALUES (NEW.tenant_id, 'session_reversal_confirmed', 'owner', NEW.branch_id, 'package_session', NEW.session_id, NEW.answered_by);
    RETURN NULL;
  END IF;
  IF NEW.state IN ('denied','rejected','approved') THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
    VALUES (NEW.tenant_id, 'session_reversal_done', NEW.requested_by, NEW.branch_id, 'package_session', NEW.session_id, coalesce(NEW.decided_by, NEW.answered_by));
  END IF;
  IF NEW.state IN ('requested','approved') THEN
    SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.execution_id;
    SELECT p.id INTO v_staff FROM (VALUES (public.treatment_performer_of(e.tenant_id, e.id), 1), (e.supervisor_staff_id, 2)) p(id, n)
     WHERE p.id IS DISTINCT FROM NEW.requested_by
       AND public.staff_works_at(NEW.tenant_id, p.id, NEW.branch_id, CASE WHEN NEW.state = 'requested' AND p.n = 1 THEN ARRAY['doctor','nurse','therapist'] ELSE ARRAY['doctor'] END,
                                 clock_timestamp(), NULL, NULL)
     ORDER BY p.n LIMIT 1;
    INSERT INTO public.notifications (tenant_id, type, recipient_role, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
    VALUES (NEW.tenant_id, CASE WHEN NEW.state = 'requested' THEN 'session_reversal_asked' ELSE 'session_reversal_record' END,
            CASE WHEN v_staff IS NULL THEN 'facility_head' END, v_staff, NEW.branch_id, 'package_session', NEW.session_id, coalesce(NEW.decided_by, NEW.requested_by));
  END IF;
  RETURN NULL;
END
$function$;
