-- 0260_merge_undo_repairs: c-base-1
-- P19, second pass (RULEBOOK 33; PR-85). Expand-only. REVIEW_REQUIRED (money, patient data).
--
-- 1. The bill of a package that goes back to the second person goes with it. Left behind, her next instalment from her balance was taken from the
--    other patient's balance, and the bill and its receipts carried the other patient's name.
-- 2. A session used from the other's package that was settled against the balance (nobody short, so no shortage row) could still be given back
--    through Koreksi Sesi Paket: paid twice.
-- 3. A session set aside for a visit of the other person while the merge is undone: the page asks whose visit it is; the session goes back to its
--    package, and one whose treatment has started counts as used. The result shown is stale once such a session is used.
-- 4. The page says how many open visits and coming appointments still carry the kept name.

ALTER TABLE "patient_merge_moves" DROP CONSTRAINT "patient_merge_moves_check";--> statement-breakpoint
ALTER TABLE "patient_merge_moves" ADD CONSTRAINT "patient_merge_moves_check" CHECK (("patient_merge_moves"."role" = 'source' and "patient_merge_moves"."object_kind" in ('appointment','visit','invoice','balance_top_up','refund','receivable','package','booking_deposit') and "patient_merge_moves"."amount" is null
        or "patient_merge_moves"."role" = 'moved' and "patient_merge_moves"."object_kind" in ('package','booking_deposit','receivable','refund','instalment_schedule','invoice')
        or "patient_merge_moves"."role" = 'used' and "patient_merge_moves"."object_kind" = 'package_session' and "patient_merge_moves"."amount" is not null)
      and ("patient_merge_moves"."amount" is null or "patient_merge_moves"."amount" >= 0));--> statement-breakpoint

-- invoices_guard (from 0095)
CREATE OR REPLACE FUNCTION public.invoices_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'invoices are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'draft' OR NEW.void_approval_id IS NOT NULL THEN
      RAISE EXCEPTION 'an invoice opens as a draft' USING ERRCODE = '42501';
    END IF;
  ELSE
    -- P19: a merge undo gives the bill of a package back with the package, exactly as patient_merge_moves says
    IF NEW.patient_id IS DISTINCT FROM OLD.patient_id AND public.patient_merge_moved('invoice', to_jsonb(OLD), to_jsonb(NEW)) THEN
      RETURN NEW;
    END IF;
    IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.sold_branch_id, NEW.patient_id, NEW.visit_id, NEW.counter, NEW.consultation, NEW.command_key, NEW.created_by, NEW.created_as, NEW.created_at)
       IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.sold_branch_id, OLD.patient_id, OLD.visit_id, OLD.counter, OLD.consultation, OLD.command_key, OLD.created_by, OLD.created_as, OLD.created_at)
       OR OLD.state = 'void'
       OR OLD.state = 'issued' AND (NEW.state NOT IN ('issued','void')
            OR (NEW.issued_at, NEW.issued_by, NEW.issued_as, NEW.is_pkp_at_issue) IS DISTINCT FROM (OLD.issued_at, OLD.issued_by, OLD.issued_as, OLD.is_pkp_at_issue)
            OR OLD.number IS NOT NULL AND NEW.number IS DISTINCT FROM OLD.number)
       OR OLD.state = 'draft' AND NEW.state NOT IN ('draft','issued')
       OR OLD.state <> 'issued' AND NEW.void_approval_id IS DISTINCT FROM OLD.void_approval_id
       OR NEW.state = 'void' AND NOT EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = NEW.tenant_id AND ap.id = NEW.void_approval_id
                                               AND ap.type = 'invoice_void' AND ap.subject_id = NEW.id AND ap.state = 'approved') THEN
      RAISE EXCEPTION 'an invoice is frozen once issued' USING ERRCODE = '42501';
    END IF;
    IF OLD.state = 'draft' AND NEW.state = 'issued'
       AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = NEW.tenant_id AND l.invoice_id = NEW.id) THEN
      RAISE EXCEPTION 'an invoice needs a line to be issued' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF NEW.visit_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = NEW.tenant_id AND v.branch_id = NEW.branch_id
                                                AND v.id = NEW.visit_id AND v.patient_id = NEW.patient_id) THEN
    RAISE EXCEPTION 'a visit''s invoice is the visit''s patient''s' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
-- patient_merge_items (from 0254)
CREATE OR REPLACE FUNCTION public.patient_merge_items(m public.patient_merges, p_choices jsonb)
RETURNS TABLE (item text, item_id uuid, seq bigint, kind text, amount bigint, root_kind text, root_id uuid, root_day timestamptz, root_branch uuid, person text, asked boolean, owner_person text)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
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
       AND NOT EXISTS (SELECT 1 FROM public.package_beneficiaries bn WHERE bn.tenant_id = s.tenant_id AND bn.package_id = s.package_id AND bn.patient_id IN (m.survivor_id, m.merged_id)
                          AND bn.granted_at <= coalesce(s.redeemed_at, clock_timestamp()) AND (bn.removed_at IS NULL OR bn.removed_at > coalesce(s.redeemed_at, clock_timestamp()))))
  SELECT x.item, x.item_id, x.seq, x.kind, x.amount, r.kind, r.id, r.day, r.branch, w.person, w.asked,
         CASE WHEN x.package_id IS NOT NULL THEN (SELECT o.person FROM public.patient_merge_root(m.tenant_id, 'package', x.package_id) q
                                                    CROSS JOIN LATERAL public.patient_merge_person(m, q.kind, q.id, q.patient, q.made_at, p_choices) o) END
    FROM x CROSS JOIN LATERAL public.patient_merge_root(m.tenant_id, x.sk, x.sid) r
    CROSS JOIN LATERAL public.patient_merge_person(m, r.kind, r.id, r.patient, r.made_at, p_choices) w
$$;--> statement-breakpoint
-- patient_merge_outcome (from 0254)
CREATE OR REPLACE FUNCTION public.patient_merge_outcome(m public.patient_merges, p_choices jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  own bigint := coalesce((SELECT b.balance_after FROM public.balance_entries b JOIN public.balance_accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
                           WHERE b.tenant_id = m.tenant_id AND a.patient_id = m.survivor_id AND b.created_at <= m.merged_at ORDER BY b.seq DESC LIMIT 1), 0);
  second bigint := 0;
  owed bigint := 0; -- above 0: the kept person used the second person's money; below 0: the other way round
  v bigint;
  e record;
BEGIN
  FOR e IN SELECT i.* FROM public.patient_merge_items(m, p_choices) i WHERE i.item = 'balance_entry' ORDER BY i.seq LOOP
    IF e.amount > 0 THEN
      IF e.person = 'merged' THEN second := second + e.amount; ELSE own := own + e.amount; END IF;
    ELSIF e.person = 'merged' THEN
      v := least(second, -e.amount);
      second := second - v; own := own + e.amount + v; owed := owed + e.amount + v;
    ELSE
      v := least(own, -e.amount);
      own := own - v; second := second + e.amount + v; owed := owed - e.amount - v;
    END IF;
  END LOOP;
  owed := owed + coalesce((SELECT sum(CASE WHEN i.owner_person = 'merged' THEN i.amount ELSE -i.amount END) FROM public.patient_merge_items(m, p_choices) i
                            WHERE i.item = 'package_session' AND i.kind <> 'reserved' AND i.person <> i.owner_person), 0);
  RETURN jsonb_build_object('moved', second, 'left', own, 'short', abs(owed), 'short_person', CASE WHEN owed > 0 THEN 'merged' WHEN owed < 0 THEN 'survivor' END,
    'stamp', (SELECT md5(coalesce(string_agg(i.item || i.item_id || i.kind || i.amount, ',' ORDER BY i.item, i.item_id), '')) FROM public.patient_merge_items(m, '[]'::jsonb) i));
END
$$;--> statement-breakpoint
-- patient_unmerge_do (from 0254)
CREATE OR REPLACE FUNCTION public.patient_unmerge_do(p_merge uuid, p_reason text, p_choices jsonb, p_stamp text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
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
$$;--> statement-breakpoint
-- patient_unmerge_view (from 0254)
CREATE OR REPLACE FUNCTION public.patient_unmerge_view(p_merge uuid, p_choices jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.patient_merge_actor();
  m public.patient_merges;
  r jsonb;
BEGIN
  SELECT * INTO m FROM public.patient_merges WHERE tenant_id = a.tenant_id AND id = p_merge;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: merge not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p_choices) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: choices' USING ERRCODE = '22023';
  END IF;
  r := jsonb_build_object('id', m.id, 'merged_at', m.merged_at, 'undone_at', m.undone_at,
    'survivor', (SELECT jsonb_build_object('id', p.id, 'name', p.full_name, 'mrn', p.mrn) FROM public.patients p WHERE p.tenant_id = m.tenant_id AND p.id = m.survivor_id),
    'merged', (SELECT jsonb_build_object('id', p.id, 'name', p.full_name, 'mrn', p.mrn) FROM public.patients p WHERE p.tenant_id = m.tenant_id AND p.id = m.merged_id),
    -- visits opened on the kept data while merged stay there: a doctor corrects the medical record
    'visits', (SELECT count(*) FROM public.visits v WHERE v.tenant_id = m.tenant_id AND v.patient_id = m.survivor_id AND v.created_at > m.merged_at AND (m.undone_at IS NULL OR v.created_at < m.undone_at)),
    -- what the front desk still has to put on the right name
    'open_visits', (SELECT count(*) FROM public.visits v WHERE v.tenant_id = m.tenant_id AND v.patient_id = m.survivor_id AND v.closed_at IS NULL
                      AND v.created_at > m.merged_at AND (m.undone_at IS NULL OR v.created_at < m.undone_at)),
    'appointments', (SELECT count(*) FROM public.appointments v WHERE v.tenant_id = m.tenant_id AND v.patient_id = m.survivor_id AND v.state IN ('held','booked','confirmed')
                       AND v.starts_at > clock_timestamp() AND v.created_at > m.merged_at AND (m.undone_at IS NULL OR v.created_at < m.undone_at)));
  IF m.undone_at IS NOT NULL THEN
    RETURN r || jsonb_build_object(
      'moved', coalesce((SELECT sum(b.amount) FROM public.balance_entries b WHERE b.tenant_id = m.tenant_id AND b.kind = 'merge_undo_in' AND b.source_kind = 'patient_merge' AND b.source_id = m.id), 0),
      'counts', coalesce((SELECT jsonb_object_agg(q.k, q.n) FROM (SELECT mv.object_kind AS k, count(*) AS n FROM public.patient_merge_moves mv
                           WHERE mv.tenant_id = m.tenant_id AND mv.merge_id = m.id AND mv.role = 'moved' GROUP BY 1) q), '{}'::jsonb),
      'shortage', (SELECT jsonb_build_object('person', CASE WHEN s.patient_id = m.merged_id THEN 'merged' ELSE 'survivor' END, 'amount', s.amount, 'state', s.state)
                     FROM public.patient_merge_shortages s WHERE s.tenant_id = m.tenant_id AND s.merge_id = m.id));
  END IF;
  RETURN r || jsonb_build_object('outcome', public.patient_merge_outcome(m, p_choices),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', q.root_kind, 'id', q.root_id, 'day', q.root_day, 'branch', br.name, 'timezone', br.timezone, 'person', q.person, 'asked', q.asked, 'items', q.items)
                                       ORDER BY q.root_day, q.root_id)
                        FROM (SELECT i.root_kind, i.root_id, i.root_day, i.root_branch, i.person, i.asked,
                                     jsonb_agg(jsonb_build_object('item', i.item, 'kind', i.kind, 'amount', i.amount) ORDER BY i.item, i.seq, i.item_id) AS items
                                FROM public.patient_merge_items(m, p_choices) i WHERE i.root_id IS NOT NULL GROUP BY 1, 2, 3, 4, 5, 6) q
                        LEFT JOIN public.branches br ON br.tenant_id = m.tenant_id AND br.id = q.root_branch), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- package_session_reversal_block (from 0254)
CREATE OR REPLACE FUNCTION public.package_session_reversal_block(s public.package_sessions) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN s.state <> 'redeemed' THEN 'not_counted' 
    -- P19: its value is already settled after a merge was undone, with the owner or against the balance; never given back twice
    WHEN EXISTS (SELECT 1 FROM public.patient_merge_moves mv
                  WHERE mv.tenant_id = s.tenant_id AND mv.role = 'used' AND mv.object_kind = 'package_session' AND mv.object_id = s.id 
                    AND NOT EXISTS (SELECT 1 FROM public.patient_merge_shortages h WHERE h.tenant_id = mv.tenant_id AND h.merge_id = mv.merge_id AND h.state = 'refused')) THEN 'merge_settled'
    WHEN s.vat_amount > 0 OR s.vat_recognised_amount > 0 THEN 'taxed'
    WHEN EXISTS (SELECT 1 FROM public.package_substitutions u JOIN public.invoice_lines l ON l.tenant_id = u.tenant_id AND l.substitution_id = u.id
                   JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
                  WHERE u.tenant_id = s.tenant_id AND u.session_id = s.id) THEN 'difference' END
$$;
