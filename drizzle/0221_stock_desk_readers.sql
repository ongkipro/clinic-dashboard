-- 0221_stock_desk_readers: b-stock-1 (GAPS-NEXT N08; R3 for the readers of patient data). Readers only: no table, no column, no row changes.
--   1. pharmacy_dispensing_get (only body 0082) also says whether the allergy question was ever answered (allergy_history), so the hand-over
--      never reads as "no allergy" for a patient nobody asked.
--   2. prescription_copy (new): the salinan resep of one signed prescription with the pharmacist who makes the copy. No diagnosis, no visit
--      notes. Permenkes 34/2021 (article 9), Permenkes 26/1981 article 7, Permenkes 73/2016 annex: everything of the original plus the
--      facility's name, address and licence, the pharmacist's name and SIPA, and det/nedet per medicine. PROVISIONAL (responsible pharmacist).
--   3. material_issued_today (new): what left for the treatment rooms today, per issue: item, amount and batch.
--   4. stock_recall_list (new): batches to trace, for the facility head and the pharmacist. Names no patient; the trace itself stays
--      pharmacy_recall_trace, which audits.
--   5. stock_card_period (new): the stock card between two dates, with the balance before and after and the other side of a transfer.
CREATE OR REPLACE FUNCTION public.pharmacy_dispensing_get(p_dispensing uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist','doctor','facility_head','records_officer']);
  d public.dispensings;
  pi public.prescription_items;
  rx public.prescriptions;
BEGIN
  SELECT * INTO d FROM public.dispensings x WHERE x.tenant_id = a.tenant_id AND x.id = p_dispensing;
  IF NOT FOUND OR d.branch_id <> a.branch_id OR NOT public.pharmacy_readable(d.tenant_id, d.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: dispensing not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pi FROM public.prescription_items x WHERE x.tenant_id = d.tenant_id AND x.id = d.prescription_item_id;
  SELECT * INTO rx FROM public.prescriptions x WHERE x.tenant_id = d.tenant_id AND x.id = pi.prescription_id;
  PERFORM public.audit_append('clinical_read', 'dispensing', d.id, 'success', 'dispensing_viewed');
  RETURN public.pharmacy_dispensing_row(d) || jsonb_build_object(
    'birth_date', (SELECT pt.birth_date FROM public.patients pt WHERE pt.tenant_id = d.tenant_id AND pt.id = d.patient_id),
    'cautions', public.exam_cautions(d.tenant_id, d.patient_id),
    -- never: no answer anywhere; unknown: only "Tidak tahu"; asked: an answer (an allergy, or that there is none)
    'allergy_history', (SELECT CASE WHEN bool_or(lower(btrim(f.value)) <> 'tidak tahu') THEN 'asked' WHEN count(*) > 0 THEN 'unknown' ELSE 'never' END
                          FROM public.intake_facts f LEFT JOIN public.intakes i ON i.tenant_id = f.tenant_id AND i.id = f.intake_id
                         WHERE f.tenant_id = d.tenant_id AND f.kind = 'allergy' AND (f.intake_id IS NULL OR i.state = 'sent')
                           AND f.patient_id = ANY (public.patient_cluster(d.tenant_id, public.patient_canonical(d.tenant_id, d.patient_id)))),
    'prescription', CASE WHEN rx.id IS NOT NULL THEN jsonb_build_object('id', rx.id, 'state', rx.state, 'is_acute', rx.is_acute, 'signed_at', rx.signed_at,
      'valid_until', rx.valid_until, 'prescriber', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = rx.tenant_id AND s.id = rx.prescriber_staff_id),
      'signa', pi.signa, 'kfa_code', pi.kfa_code) END,
    'checks', d.checks, 'exception_note', d.exception_note, 'cancel_reason', d.cancel_reason,
    'handed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.handed_by),
    'batches', coalesce((SELECT jsonb_agg(jsonb_build_object('batch_id', l.batch_id, 'batch_no', b.batch_no, 'expiry', b.expiry, 'quantity', l.quantity) ORDER BY b.expiry, l.batch_id)
                           FROM public.dispensing_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
                          WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE FUNCTION public.prescription_copy(p_dispensing uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist']);
  rx public.prescriptions;
  b public.branches;
  v_today date;
BEGIN
  SELECT r.* INTO rx FROM public.dispensings d
    JOIN public.prescription_items i ON i.tenant_id = d.tenant_id AND i.id = d.prescription_item_id
    JOIN public.prescriptions r ON r.tenant_id = i.tenant_id AND r.id = i.prescription_id
   WHERE d.tenant_id = a.tenant_id AND d.id = p_dispensing AND d.branch_id = a.branch_id;
  IF NOT FOUND OR rx.branch_id <> a.branch_id OR rx.signed_at IS NULL OR NOT public.pharmacy_readable(rx.tenant_id, rx.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: prescription not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = rx.tenant_id AND x.id = rx.branch_id;
  v_today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  PERFORM public.audit_append('clinical_read', 'prescription', rx.id, 'success', 'prescription_copied');
  RETURN jsonb_build_object('id', rx.id, 'state', rx.state, 'signed_at', rx.signed_at, 'printed_at', clock_timestamp(),
    'clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = rx.tenant_id), 'branch', b.name, 'address', b.address, 'licence_number', b.licence_number,
    'patient', public.pharmacy_patient_json(rx.tenant_id, rx.visit_id),
    'birth_date', (SELECT pt.birth_date FROM public.visits v JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = v.patient_id
                    WHERE v.tenant_id = rx.tenant_id AND v.id = rx.visit_id),
    'prescriber', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = rx.tenant_id AND s.id = rx.prescriber_staff_id),
    'prescriber_sip', (SELECT c.number FROM public.staff_credentials c WHERE c.tenant_id = rx.tenant_id AND c.staff_id = rx.prescriber_staff_id AND c.kind = 'sip'
                          AND c.branch_id = rx.branch_id AND c.state = 'verified' ORDER BY c.valid_from DESC, c.id DESC LIMIT 1),
    'pharmacist', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'pharmacist_sipa', (SELECT c.number FROM public.staff_credentials c WHERE c.tenant_id = a.tenant_id AND c.staff_id = a.staff_id AND c.kind = 'sipa'
                          AND c.branch_id = rx.branch_id AND c.state = 'verified' AND c.valid_from <= v_today AND (c.expires_on IS NULL OR c.expires_on >= v_today)
                          ORDER BY c.valid_from DESC, c.id DESC LIMIT 1),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'item', public.pharmacy_item_name(i.tenant_id, i.stock_item_id), 'signa', i.signa,
                                 'quantity', i.quantity, 'external_use', i.external_use,
                                 'handed', EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = i.tenant_id AND d.prescription_item_id = i.id AND d.state = 'handed'))
                                 ORDER BY i.added_at, i.id)
                         FROM public.prescription_items i WHERE i.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND i.removed_at IS NULL), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE FUNCTION public.material_issued_today() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist']);
  b public.branches;
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = a.branch_id;
  IF NOT FOUND OR NOT public.pharmacy_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', i.id, 'request_id', i.request_id, 'at', i.issued_at,
             'patient', public.pharmacy_patient_json(i.tenant_id, r.visit_id) ->> 'name',
             'from', (SELECT d.name FROM public.depots d WHERE d.tenant_id = i.tenant_id AND d.id = i.from_depot_id),
             'to', (SELECT d.name FROM public.depots d WHERE d.tenant_id = r.tenant_id AND d.id = r.room_depot_id),
             'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = i.issued_by),
             'lines', (SELECT jsonb_agg(jsonb_build_object('name', public.pharmacy_item_name(l.tenant_id, l.item_id) ->> 'name', 'unit', public.pharmacy_item_name(l.tenant_id, l.item_id) ->> 'unit',
                                'batch_no', bt.batch_no, 'expiry', bt.expiry, 'quantity', l.quantity) ORDER BY l.id)
                         FROM public.material_issue_lines l JOIN public.stock_batches bt ON bt.tenant_id = l.tenant_id AND bt.id = l.batch_id
                        WHERE l.tenant_id = i.tenant_id AND l.issue_id = i.id)) ORDER BY i.issued_at DESC, i.id DESC)
      FROM public.material_issues i JOIN public.material_requests r ON r.tenant_id = i.tenant_id AND r.id = i.request_id
     WHERE i.tenant_id = a.tenant_id AND i.branch_id = a.branch_id
       AND i.issued_at >= ((clock_timestamp() AT TIME ZONE b.timezone)::date)::timestamp AT TIME ZONE b.timezone), '[]'::jsonb);
END
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_recall_list(p_query text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist','facility_head']);
  v_q text := lower(btrim(coalesce(p_query, '')));
BEGIN
  IF length(v_q) > 80 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: query' USING ERRCODE = '22023';
  END IF;
  -- Without a query: what is recalled or held. With one: any batch of the branch by batch number or product name.
  RETURN jsonb_build_object('branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    'rows', coalesce((SELECT jsonb_agg(j ORDER BY o, e, id) FROM (
      SELECT CASE b.state WHEN 'recalled' THEN 0 WHEN 'active' THEN 2 ELSE 1 END AS o, b.expiry AS e, b.id,
             jsonb_build_object('id', b.id, 'name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'expiry', b.expiry, 'state', b.state, 'quantity', b.quantity,
               'hold', (SELECT jsonb_build_object('reason', h.reason, 'at', h.at) FROM public.stock_batch_holds h
                         WHERE b.state <> 'active' AND h.tenant_id = b.tenant_id AND h.batch_id = b.id ORDER BY h.at DESC, h.id DESC LIMIT 1)) AS j
        FROM public.stock_batches b JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
       WHERE b.tenant_id = a.tenant_id AND b.branch_id = a.branch_id
         AND CASE WHEN v_q = '' THEN b.state <> 'active' ELSE strpos(lower(b.batch_no), v_q) > 0 OR strpos(lower(lb.name), v_q) > 0 END
       ORDER BY 1, 2, 3 LIMIT 101) x), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_card_period(p_item uuid, p_branch uuid, p_from date, p_to date, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
  v_mask boolean := a.role IN ('purchasing','auditor');
  v_tz text;
  v_since timestamptz;
  v_until timestamptz;
BEGIN
  IF p_from > p_to OR p_from < DATE '2000-01-01' OR p_to > DATE '2999-12-31' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.stock_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch;
  v_since := p_from::timestamp AT TIME ZONE v_tz;
  v_until := (p_to + 1)::timestamp AT TIME ZONE v_tz;
  RETURN jsonb_build_object(
    'opening', CASE WHEN v_since IS NOT NULL THEN (SELECT coalesce(sum(m.quantity), 0) FROM public.stock_movements m
                      WHERE m.tenant_id = a.tenant_id AND m.branch_id = v_branch AND m.item_id = p_item AND m.created_at < v_since) END,
    'closing', (SELECT coalesce(sum(m.quantity), 0) FROM public.stock_movements m
                 WHERE m.tenant_id = a.tenant_id AND m.branch_id = v_branch AND m.item_id = p_item AND (v_until IS NULL OR m.created_at < v_until)),
    'rows', coalesce((
    SELECT jsonb_agg(j ORDER BY s DESC) FROM (
      SELECT m.seq AS s, jsonb_build_object('id', m.id, 'kind', m.kind, 'quantity', m.quantity, 'balance_after', m.balance_after, 'created_at', m.created_at,
               'created_as', m.created_as, 'batch_id', m.batch_id, 'batch_no', b.batch_no, 'expiry', b.expiry,
               'created_by_name', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = m.tenant_id AND st.id = m.created_by),
               'reason', CASE WHEN v_mask AND m.kind IN ('issue','consume','return','waste','dispense') THEN NULL ELSE m.reason END,
               'source_kind', m.source_kind,
               'source_id', CASE WHEN v_mask AND m.kind IN ('issue','consume','return','waste','dispense') THEN NULL ELSE m.source_id END,
               'depot', (SELECT d.name FROM public.depots d WHERE d.tenant_id = m.tenant_id AND d.id = m.depot_id),
               -- The other side of a transfer: a depot of this branch, or the other branch by its name.
               'other', CASE WHEN m.kind IN ('transfer_out','transfer_in') AND m.source_kind = 'depot_transfer' THEN (
                 SELECT CASE WHEN t.state = 'cancelled' AND m.kind = 'transfer_in' THEN NULL
                             WHEN t.kind = 'inter' THEN (SELECT x.name FROM public.branches x WHERE x.tenant_id = t.tenant_id AND x.id = CASE m.kind WHEN 'transfer_out' THEN t.to_branch_id ELSE t.from_branch_id END)
                             ELSE (SELECT x.name FROM public.depots x WHERE x.tenant_id = t.tenant_id AND x.id = CASE m.kind WHEN 'transfer_out' THEN t.to_depot_id ELSE t.from_depot_id END) END
                   FROM public.depot_transfers t WHERE t.tenant_id = m.tenant_id AND t.id = m.source_id) END,
               'returned', m.kind = 'transfer_in' AND m.source_kind = 'depot_transfer'
                           AND EXISTS (SELECT 1 FROM public.depot_transfers t WHERE t.tenant_id = m.tenant_id AND t.id = m.source_id AND t.state = 'cancelled')) AS j
        FROM public.stock_movements m JOIN public.stock_batches b ON b.tenant_id = m.tenant_id AND b.id = m.batch_id
       WHERE m.tenant_id = a.tenant_id AND m.branch_id = v_branch AND m.item_id = p_item
         AND (v_since IS NULL OR m.created_at >= v_since) AND (v_until IS NULL OR m.created_at < v_until)
       ORDER BY m.seq DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 10001)) x), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.prescription_copy(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_issued_today() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_recall_list(text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_card_period(uuid, uuid, date, date, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.prescription_copy(uuid) TO clinic_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.material_issued_today() TO clinic_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_recall_list(text) TO clinic_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_card_period(uuid, uuid, date, date, integer) TO clinic_app;--> statement-breakpoint
-- The expiry figures of the pharmacist home (0212) and K18 (0187) read the same number of days as the stock lists (0217, stock_expiry_days:
-- 180 by default, never below 90). Nothing else in the two bodies changed; grants stay (CREATE OR REPLACE).
CREATE OR REPLACE FUNCTION public.dashboard_home(p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['facility_head','marketing','pharmacist','purchasing','auditor','owner'], p_branch);
  t uuid := a.tenant_id;
  bid uuid := a.branch_id;
  v_now timestamptz := clock_timestamp();
  v_today date := public.tax_local_date(a.tenant_id, clock_timestamp(), a.branch_id);
  v_month date := date_trunc('month', public.tax_local_date(a.tenant_id, clock_timestamp(), a.branch_id))::date;
  v_k13 jsonb;
  v_k14 jsonb;
BEGIN
  IF a.role = 'facility_head' THEN
    RETURN jsonb_build_object('home', 'klinis', 'branch_id', bid, 'today', v_today,
      'complaints_open', (SELECT count(*) FROM public.complaint_tasks c WHERE c.tenant_id = t AND c.branch_id = bid AND c.kind = 'klinis' AND c.state <> 'resolved'),
      'corrections_pending', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'requested_at', r.requested_at, 'requested_by', s.display_name) ORDER BY r.requested_at)
          FROM public.record_corrections r JOIN public.staff s ON s.tenant_id = r.tenant_id AND s.id = r.requested_by
         WHERE r.tenant_id = t AND r.branch_id = bid AND r.state = 'pending'), '[]'::jsonb),
      -- verified STR/SIP of staff of this branch expiring within 60 days (the 0068 alert thresholds 60/30/7)
      'credentials_expiring', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'staff', s.display_name, 'kind', c.kind, 'expires_on', c.expires_on) ORDER BY c.expires_on, c.id)
          FROM public.staff_credentials c JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = c.staff_id
         WHERE c.tenant_id = t AND c.state = 'verified' AND c.expires_on IS NOT NULL AND c.expires_on <= v_today + 60
           -- r3 (review 3ba1bf52 F1; 0068 credential_readable): a branch permit (SIP/SIPP/SIPA) of THIS branch only; a branch-independent STR when
           -- its holder holds a clinical role at this branch
           AND (c.branch_id = bid
                OR c.branch_id IS NULL AND EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = c.tenant_id AND sb.staff_id = c.staff_id AND sb.branch_id = bid
                                                     AND sb.role IN ('doctor','nurse','therapist','pharmacist','facility_head')))), '[]'::jsonb),
      'satusehat_rejected', (SELECT count(*) FROM public.satusehat_links l WHERE l.tenant_id = t AND l.branch_id = bid AND l.status IN ('failed','exception')),
      'incidents_open', (SELECT count(*) FROM public.clinical_incidents i WHERE i.tenant_id = t AND i.branch_id = bid AND i.state <> 'closed'));
  ELSIF a.role = 'marketing' THEN
    -- r3 (review 3ba1bf52 F5; 19 :40, UX-60): source (K13) and response (K14) for the stated month-to-date window, read through
    -- dashboard_kpi itself (same actor, same branch view) so the home never diverges from the KPI
    v_k13 := public.dashboard_kpi('k13', v_month, v_today, bid, false);
    v_k14 := public.dashboard_kpi('k14', v_month, v_today, bid, false);
    RETURN jsonb_build_object('home', 'marketing', 'branch_id', bid, 'today', v_today, 'month_from', v_month,
      'window', jsonb_build_object('from', v_month, 'to', v_today),
      'k13', jsonb_build_object('lead', coalesce((v_k13 -> 'by_dim' ->> 'lead')::bigint, 0), 'booked', coalesce((v_k13 -> 'by_dim' ->> 'booked')::bigint, 0),
                                'arrived', coalesce((v_k13 -> 'by_dim' ->> 'arrived')::bigint, 0), 'paid', coalesce((v_k13 -> 'by_dim' ->> 'paid')::bigint, 0),
                                'by_source', v_k13 -> 'by_grp1'),
      'k14', v_k14 -> 'extra',
      'leads_by_stage', coalesce((SELECT jsonb_object_agg(x.stage, x.n) FROM (SELECT l.stage, count(*) n FROM public.leads l
          WHERE l.tenant_id = t AND (bid IS NULL OR l.branch_id = bid) GROUP BY l.stage) x), '{}'::jsonb),
      -- promo code performance this month: uses and discount value per code (K25 itself is T-116)
      'promo_this_month', coalesce((SELECT jsonb_agg(jsonb_build_object('code', x.code, 'uses', x.n, 'discount', x.d) ORDER BY x.code) FROM (
          SELECT c.code, count(*) n, sum(u.discount)::bigint d FROM public.promo_usages u JOIN public.promo_codes c ON c.tenant_id = u.tenant_id AND c.id = u.promo_id
           WHERE u.tenant_id = t AND u.state = 'consumed' AND (bid IS NULL OR u.branch_id = bid)
             AND public.tax_local_date(t, u.consumed_at, u.branch_id) >= v_month GROUP BY c.code) x), '[]'::jsonb),
      -- dormant: canonical patients whose last visit is older than the SET-22 dormant days but within 12 months (K21's population)
      'dormant_patients', (SELECT count(*) FROM (SELECT public.patient_canonical(t, v.patient_id) cp, max(v.checked_in_at) last_at
          FROM public.visits v WHERE v.tenant_id = t AND (bid IS NULL OR v.branch_id = bid) GROUP BY 1) x
         WHERE x.last_at < v_now - make_interval(days => coalesce((public.setting_value_at('SET-22', NULL, v_now) ->> 'tidak_datang')::integer, 90))
           AND x.last_at >= v_now - interval '12 months'),
      'surveys_this_month', (SELECT jsonb_build_object('count', count(*), 'average', round(avg(s.score), 2), 'low', count(*) FILTER (WHERE s.score <= 2))
          FROM public.surveys s WHERE s.tenant_id = t AND (bid IS NULL OR s.branch_id = bid) AND public.tax_local_date(t, s.recorded_at, s.branch_id) >= v_month));
  ELSIF a.role = 'pharmacist' THEN
    RETURN jsonb_build_object('home', 'apotek', 'branch_id', bid, 'today', v_today,
      'to_prepare', (SELECT count(*) FROM public.dispensings d WHERE d.tenant_id = t AND d.branch_id = bid AND d.state = 'queued'),
      'to_hand_over', (SELECT count(*) FROM public.dispensings d WHERE d.tenant_id = t AND d.branch_id = bid AND d.state = 'prepared'),
      -- 0212: material returns waiting for the pharmacist: the rows of material_return_list (0199)
      'returns_waiting', (SELECT count(*) FROM public.material_returns m WHERE m.tenant_id = t AND m.branch_id = bid AND m.state = 'pending'),
      'near_expiry', (SELECT count(*) FROM public.stock_batches b WHERE b.tenant_id = t AND b.branch_id = bid AND b.quantity > 0
                        AND public.stock_unfit_reason(b, v_now) IS NULL
                        AND b.expiry <= v_today + public.stock_expiry_days(t, bid, v_now)),
      -- opened vials still open: lapsed (use-by passed) and due within 24 hours
      'vials_lapsed', (SELECT count(*) FROM public.opened_vials v WHERE v.tenant_id = t AND v.branch_id = bid AND v.state = 'open' AND v.use_by <= v_now),
      'vials_due_24h', (SELECT count(*) FROM public.opened_vials v WHERE v.tenant_id = t AND v.branch_id = bid AND v.state = 'open'
                          AND v.use_by > v_now AND v.use_by <= v_now + interval '24 hours'),
      'po_received_today', (SELECT count(*) FROM public.goods_receipts g WHERE g.tenant_id = t AND g.branch_id = bid AND public.tax_local_date(t, g.received_at, g.branch_id) = v_today),
      'batches_held', (SELECT jsonb_build_object('quarantined', count(*) FILTER (WHERE b.state IN ('quarantined','temperature_excursion')), 'recalled', count(*) FILTER (WHERE b.state = 'recalled'))
          FROM public.stock_batches b WHERE b.tenant_id = t AND b.branch_id = bid AND b.quantity > 0 AND b.state <> 'active'));
  ELSIF a.role = 'purchasing' THEN
    RETURN jsonb_build_object('home', 'pembelian', 'branch_id', bid, 'today', v_today,
      'below_min_by_branch', coalesce((SELECT jsonb_object_agg(x.branch_id, x.n) FROM (
          SELECT l.branch_id, count(*) n FROM public.stock_levels l
           WHERE l.tenant_id = t AND (bid IS NULL OR l.branch_id = bid) AND l.min_qty IS NOT NULL
             AND coalesce((SELECT sum(public.stock_fit_qty(b, v_now)) FROM public.stock_batches b
                            WHERE b.tenant_id = l.tenant_id AND b.branch_id = l.branch_id AND b.item_id = l.item_id), 0) < l.min_qty
           GROUP BY l.branch_id) x), '{}'::jsonb),
      'po_open', (SELECT count(*) FROM public.purchase_orders p WHERE p.tenant_id = t AND (bid IS NULL OR p.branch_id = bid) AND p.state IN ('sent','partially_received')),
      -- open supplier invoices due within 7 days (or overdue): count and outstanding
      'payables_due', (SELECT jsonb_build_object('count', count(*), 'outstanding', coalesce(sum(i.total - i.paid_amount - i.credited_amount), 0)::bigint)
          FROM public.supplier_invoices i WHERE i.tenant_id = t AND (bid IS NULL OR i.branch_id = bid) AND i.state = 'open'
           AND public.payables_date(i.due_date) <= v_today + 7));
  ELSE -- auditor, owner: Ringkasan Audit for this month (Panel 2: existing facts only, no score or table)
    RETURN jsonb_build_object('home', 'audit', 'branch_id', bid, 'today', v_today, 'month_from', v_month,
      'manual_discounts', (SELECT jsonb_build_object('count', count(*), 'discount', coalesce(sum(l.discount), 0)::bigint)
          FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state IN ('issued','void')
         WHERE l.tenant_id = t AND l.discount_kind = 'manual' AND (bid IS NULL OR l.branch_id = bid) AND public.tax_local_date(t, i.issued_at, i.branch_id) >= v_month),
      'voids', (SELECT jsonb_build_object('count', count(*)) FROM public.invoices i
         WHERE i.tenant_id = t AND i.state = 'void' AND (bid IS NULL OR i.branch_id = bid) AND public.tax_local_date(t, i.voided_at, i.branch_id) >= v_month),
      -- the latest count of each shift counted this month with a difference
      'cash_variance', (SELECT jsonb_build_object('count', count(*), 'absolute', coalesce(sum(abs(x.counted_cash - x.expected_cash)), 0)::bigint) FROM (
          SELECT DISTINCT ON (c.shift_id) c.* FROM public.cash_shift_counts c WHERE c.tenant_id = t AND (bid IS NULL OR c.branch_id = bid)
             AND public.tax_local_date(t, c.counted_at, c.branch_id) >= v_month ORDER BY c.shift_id, c.seq DESC) x WHERE x.counted_cash <> x.expected_cash),
      'stock_variance', (SELECT jsonb_build_object('counts', count(DISTINCT c.id), 'lines', count(*)) FROM public.stock_count_lines x
          JOIN public.stock_counts c ON c.tenant_id = x.tenant_id AND c.id = x.count_id
         WHERE x.tenant_id = t AND (bid IS NULL OR x.branch_id = bid) AND c.state IN ('pending_approval','applied') AND x.counted_qty IS NOT NULL
           AND x.counted_qty <> x.system_qty AND public.tax_local_date(t, coalesce(c.closed_at, c.submitted_at), c.branch_id) >= v_month),
      'write_offs', (SELECT jsonb_build_object('count', count(*), 'amount', coalesce(sum(w.amount), 0)::bigint) FROM public.write_offs w
         WHERE w.tenant_id = t AND (bid IS NULL OR w.branch_id = bid) AND public.tax_local_date(t, w.created_at, w.branch_id) >= v_month));
  END IF;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dashboard_kpi(p_kpi text, p_from date, p_to date, p_branch uuid DEFAULT NULL, p_detail boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  -- 07 "Dashboards": owner, admin pusat, manager (own branch), finance full; auditor read; marketing K13; purchasing and pharmacist K18;
  -- central CS K13 (PR-33e). K5 keeps the sub-ledger readers' roles (owner, finance, auditor).
  v_roles text[] := CASE p_kpi
    WHEN 'k5' THEN ARRAY['owner','finance','auditor']
    WHEN 'k13' THEN ARRAY['owner','admin_pusat','manager','finance','auditor','central_cs','marketing']
    WHEN 'k14' THEN ARRAY['owner','admin_pusat','manager','finance','auditor','central_cs','marketing']
    WHEN 'k18' THEN ARRAY['owner','admin_pusat','manager','finance','auditor','purchasing','pharmacist']
    ELSE ARRAY['owner','admin_pusat','manager','finance','auditor'] END;
  a record;
  t uuid;
  v_now timestamptz := clock_timestamp();
  v_extra jsonb;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  IF p_kpi IS NULL OR p_kpi NOT IN ('k1','k2','k3','k4','k5','k6','k7','k8','k9','k10','k11','k12','k13','k14','k15','k16','k17','k18') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kpi' USING ERRCODE = '22023';
  END IF;
  a := public.dashboard_actor(v_roles, p_branch);
  t := a.tenant_id;
  PERFORM public.subledger_period_ok(p_from, p_to);
  -- every instant whose local day can be in [p_from, p_to] in any time zone (0186, kpi_k2_facts): an index range; the exact local day decides below
  v_lo := (p_from - 1)::timestamp AT TIME ZONE 'UTC';
  v_hi := (p_to + 2)::timestamp AT TIME ZONE 'UTC';
  CREATE TEMP TABLE IF NOT EXISTS pg_temp.dash_f (branch_id uuid, day date, dim text, amount bigint, money boolean, source_kind text, source_id uuid,
                                                  grp1 text, grp2 text, refs jsonb) ON COMMIT DROP;
  TRUNCATE pg_temp.dash_f;

  -- K1 Uang masuk: payments received (not simulated, not balance usage) − cash refunds (the cash entry of a paid refund, a refunded DP);
  -- by payment / refund local date, branch where paid
  IF p_kpi = 'k1' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT f.branch_id, f.day, f.dim, f.amount, true, f.source_kind, f.source_id, NULL, NULL FROM public.kpi_k1_facts(t, p_from, p_to) f;
  END IF;

  -- K2 Layanan selesai (and the K2 part of K7): the delivered net value the sub-ledger already derives at performance (a counted single
  -- treatment's line, a handed product's line, a charged consultation fee; T-104) + redeemed package sessions at their VAT-exclusive
  -- allocated value (BILL-7), by performance local date, executing branch.
  -- 0186: only the performances of [p_from, p_to] are read (subledger_performance).
  IF p_kpi IN ('k2','k7') THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT f.branch_id, f.day, f.dim, f.amount, true, f.source_kind, f.source_id, NULL, NULL FROM public.kpi_k2_facts(t, p_from, p_to) f;
  END IF;

  -- K3 Penjualan: lines of issued invoices after discount, excl. VAT (frozen at issue), by issue local date, selling branch; − the cancelled
  -- unpaid package remainder (net share) in the month of the close; − refunded sale value (net of reversed VAT) in the month of the refund.
  -- A voided invoice is excluded entirely.
  IF p_kpi = 'k3' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, (i.issued_at AT TIME ZONE b.timezone)::date, CASE WHEN pk.id IS NULL THEN 'line' ELSE 'package' END,
           l.line_total - l.vat_amount, true, 'invoice_line', l.id, NULL, NULL
      FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
      JOIN public.branches b ON b.tenant_id = l.tenant_id AND b.id = l.branch_id
      LEFT JOIN public.packages pk ON pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id
     WHERE l.tenant_id = t AND i.issued_at >= v_lo AND i.issued_at < v_hi
    UNION ALL
    SELECT pk.sold_branch_id, public.tax_local_date(t, pk.closed_at, pk.sold_branch_id), 'cancelled_remainder',
           -((pk.remainder_cancelled * (l.line_total - l.vat_amount)) / l.line_total), true, 'package', pk.id, NULL, NULL
      FROM public.packages pk JOIN public.invoice_lines l ON l.tenant_id = pk.tenant_id AND l.id = pk.invoice_line_id
      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
     WHERE pk.tenant_id = t AND pk.remainder_cancelled > 0 AND l.line_total > 0 AND pk.closed_at >= v_lo AND pk.closed_at < v_hi
    UNION ALL
    SELECT l.branch_id, public.tax_local_date(t, r.paid_at, l.branch_id), 'refund', -(r.amount - r.vat_reversed), true, 'refund', r.id, NULL, NULL
      FROM public.refunds r JOIN public.invoice_lines l ON l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id
      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
     WHERE r.tenant_id = t AND r.state = 'paid' AND r.paid_at >= v_lo AND r.paid_at < v_hi;
  END IF;

  -- K4 Piutang at p_to (Panel 2 decision 1 (b)): open patient receivables (amount − collections − write-offs up to p_to), aged from
  -- receivables.created_at; plus the unpaid part of lines on issued invoices of visits closed by p_to, aged from invoices.issued_at.
  -- Unpaid package remainders and in-progress visits are excluded. dim = aging bucket (0-30, 31-60, 61-90, >90 days at p_to); branch of the
  -- invoice / receivable. r3 (review 3ba1bf52 F2; Sol 2026-11-20): every subtraction is a DATED fact up to p_to, so a later fact never
  -- changes an earlier report — real allocations (created_at), applied deposits (decided_at), conversions (the receivable's created_at), and
  -- a cancellation by its writer's dated fact. The only writer of a closed visit line's cancelled_amount (0121 interrupted_to_balance,
  -- addition branch) posts balance_entries 'from_interrupted_treatment' with source = the execution of the line's plan item on this visit;
  -- its created_at dates the cancellation (package_close_do cancels a package line or a substitution difference line, neither a visit line).
  -- A cancelled_amount no dated fact explains is never valued: K4 is then incomplete (no total, no aging; extra.undated_cancellations).
  IF p_kpi = 'k4' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH lc AS (
      SELECT l.id AS line_id, l.cancelled_amount,
             (SELECT min(b.created_at) FROM public.treatment_executions e
                JOIN public.balance_entries b ON b.tenant_id = e.tenant_id AND b.kind = 'from_interrupted_treatment' AND b.source_kind = 'treatment_execution' AND b.source_id = e.id
               WHERE e.tenant_id = l.tenant_id AND e.visit_id = i.visit_id AND e.plan_item_id = l.plan_item_id) AS cancelled_at
        FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
       WHERE l.tenant_id = t AND l.cancelled_amount > 0 AND l.plan_item_id IS NOT NULL AND i.visit_id IS NOT NULL),
    -- 0187: `at <= p_to` in a branch is `at` before the end of p_to there; each subtraction is summed once per line / receivable
    bt AS (SELECT b.id, b.timezone AS tz, (p_to + 1)::timestamp AT TIME ZONE b.timezone AS till FROM public.branches b WHERE b.tenant_id = t),
    rv AS (SELECT r.id, r.branch_id, r.created_at, r.amount, b.tz FROM public.receivables r JOIN bt b ON b.id = r.branch_id WHERE r.tenant_id = t AND r.created_at < b.till),
    co AS (SELECT c.receivable_id AS id, sum(c.amount) AS s FROM public.receivable_collections c JOIN bt b ON b.id = c.branch_id
            WHERE c.tenant_id = t AND c.received_at < b.till GROUP BY 1),
    wo AS (SELECT w.receivable_id AS id, sum(w.amount) AS s FROM public.write_offs w JOIN bt b ON b.id = w.branch_id
            WHERE w.tenant_id = t AND w.created_at < b.till GROUP BY 1),
    pd AS (SELECT pa.invoice_line_id AS id, sum(pa.amount) AS s FROM public.payment_allocations pa JOIN bt b ON b.id = pa.branch_id
            WHERE pa.tenant_id = t AND pa.invoice_line_id IS NOT NULL AND NOT pa.is_simulated AND pa.created_at < b.till GROUP BY 1),
    dp AS (SELECT d.applied_line_id AS id, sum(d.amount) AS s FROM public.booking_deposits d JOIN bt b ON b.id = d.branch_id
            WHERE d.tenant_id = t AND d.applied_line_id IS NOT NULL AND d.state = 'applied' AND d.decided_at < b.till GROUP BY 1),
    rc AS (SELECT rl.invoice_line_id AS id, sum(rl.amount) AS s FROM public.receivable_lines rl JOIN rv ON rv.id = rl.receivable_id WHERE rl.tenant_id = t GROUP BY 1),
    x AS (
      SELECT rv.branch_id, (rv.created_at AT TIME ZONE rv.tz)::date AS day, 'receivable'::text AS sk, rv.id AS sid,
             rv.amount - coalesce(co.s, 0) - coalesce(wo.s, 0) AS owed
        FROM rv LEFT JOIN co ON co.id = rv.id LEFT JOIN wo ON wo.id = rv.id
      UNION ALL
      SELECT l.branch_id, (i.issued_at AT TIME ZONE lb.tz)::date, CASE WHEN l.cancelled_amount > 0 AND lc.cancelled_at IS NULL THEN 'undated' ELSE 'invoice_line' END, l.id,
             l.line_total - CASE WHEN lc.cancelled_at < lb.till THEN l.cancelled_amount ELSE 0 END - coalesce(pd.s, 0) - coalesce(dp.s, 0) - coalesce(rc.s, 0)
        FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
        JOIN public.visits v ON v.tenant_id = i.tenant_id AND v.id = i.visit_id
        JOIN bt vb ON vb.id = v.branch_id AND v.closed_at < vb.till
        JOIN bt lb ON lb.id = l.branch_id
        LEFT JOIN lc ON lc.line_id = l.id LEFT JOIN pd ON pd.id = l.id LEFT JOIN dp ON dp.id = l.id LEFT JOIN rc ON rc.id = l.id
       WHERE l.tenant_id = t
         AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id))
    SELECT x.branch_id, x.day, CASE WHEN x.sk = 'undated' THEN 'undated' WHEN p_to - x.day <= 30 THEN '0-30' WHEN p_to - x.day <= 60 THEN '31-60' WHEN p_to - x.day <= 90 THEN '61-90' ELSE '>90' END,
           x.owed, true, x.sk, x.sid, NULL, NULL, NULL::jsonb
      FROM x WHERE x.owed > 0 OR x.sk = 'undated';
  END IF;

  -- K5 Kewajiban prabayar at p_to: paid-not-delivered + package liability + patient balance + booking DP, from the T-104 sub-ledger
  -- movements up to p_to (branch view = where the liability arose); expiry slice: the package liability of packages whose validity ends
  -- within 30 days after p_to; `incomplete` rows count movements inside a pre-cutover residue (the roll-forward's completeness rule).
  IF p_kpi = 'k5' THEN
    -- 0187: only these four ledgers are computed; without p_detail one row per (branch, ledger, package), dated p_to, is kept
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH m AS MATERIALIZED (
      SELECT x.* FROM public.subledger_movements(t, ARRAY['paid_not_delivered','package_liability','patient_balance','booking_dp']) x WHERE x.day <= p_to)
    SELECT m.branch_id, m.day, m.ledger, m.amount, true, m.source_kind, m.source_id, m.object_kind, m.object_id::text, NULL::jsonb FROM m WHERE p_detail
    UNION ALL
    SELECT m.branch_id, p_to, m.ledger, sum(m.amount)::bigint, true, NULL, NULL, m.object_kind, CASE WHEN m.ledger = 'package_liability' THEN m.object_id END::text, NULL
      FROM m WHERE NOT p_detail GROUP BY m.branch_id, m.ledger, m.object_kind, CASE WHEN m.ledger = 'package_liability' THEN m.object_id END
    UNION ALL
    SELECT m.branch_id, m.day, 'incomplete', 1, false, m.source_kind, m.source_id, NULL, NULL, NULL FROM m WHERE m.incomplete;
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT f.branch_id, f.day, 'packages_expiring_30', f.amount, false, f.source_kind, f.source_id, f.grp1, f.grp2
      FROM pg_temp.dash_f f JOIN public.packages pk ON pk.tenant_id = t AND pk.id = f.grp2::uuid
     WHERE f.dim = 'package_liability' AND f.grp1 = 'package' AND pk.state = 'active'
       AND public.tax_local_date(t, pk.validity_end, pk.sold_branch_id) > p_to AND public.tax_local_date(t, pk.validity_end, pk.sold_branch_id) <= p_to + 30;
  END IF;

  -- K6 Paket kedaluwarsa ke saldo: paid-unused value moved to balance at expiry, by close local date, selling branch
  IF p_kpi = 'k6' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT pk.sold_branch_id, public.tax_local_date(t, pk.closed_at, pk.sold_branch_id), 'expired_to_balance', pk.paid_unused_moved, true, 'package', pk.id, NULL, NULL
      FROM public.packages pk WHERE pk.tenant_id = t AND pk.state = 'expired' AND pk.paid_unused_moved > 0 AND pk.closed_at >= v_lo AND pk.closed_at < v_hi;
  END IF;

  -- K7 Kontribusi = K2 − material cost − product cost (moving-average movement values) − performer commission (entitlements and their
  -- adjustments), executing branch. Flags (counts, not money): `estimasi` = a bulk-estimated consumption line (0079), `uncosted` = a
  -- movement valued without a known cost (A-13: "biaya belum lengkap"), never shown as zero cost.
  IF p_kpi = 'k7' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT m.branch_id, public.tax_local_date(t, m.created_at, m.branch_id), CASE m.kind WHEN 'consume' THEN 'material_cost' ELSE 'product_cost' END,
           v.value, true, 'stock_movement', m.id, NULL, NULL
      FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
     WHERE m.tenant_id = t AND m.created_at >= v_lo AND m.created_at < v_hi AND (m.kind = 'consume' AND m.source_kind = 'material_consumption' OR m.kind = 'dispense' AND m.source_kind = 'dispensing')
    UNION ALL
    SELECT m.branch_id, public.tax_local_date(t, m.created_at, m.branch_id), 'uncosted', 1, false, 'stock_movement', m.id, NULL, NULL
      FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
     WHERE m.tenant_id = t AND m.created_at >= v_lo AND m.created_at < v_hi AND v.uncosted_qty <> 0
       AND (m.kind = 'consume' AND m.source_kind = 'material_consumption' OR m.kind = 'dispense' AND m.source_kind = 'dispensing')
    UNION ALL
    SELECT c.branch_id, public.tax_local_date(t, c.consumed_at, c.branch_id), 'estimasi', 1, false, 'material_consumption_line', x.id, NULL, NULL
      FROM public.material_consumption_lines x JOIN public.material_consumptions c ON c.tenant_id = x.tenant_id AND c.id = x.consumption_id
     WHERE x.tenant_id = t AND x.estimated AND c.consumed_at >= v_lo AND c.consumed_at < v_hi
    UNION ALL
    SELECT e.branch_id, public.tax_local_date(t, e.accrued_at, e.branch_id), 'performer_commission', -e.amount, true, 'commission_entitlement', e.id, NULL, NULL
      FROM public.commission_entitlements e JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
     WHERE e.tenant_id = t AND e.accrued_at >= v_lo AND e.accrued_at < v_hi AND c.contribution_type = 'performer'
    UNION ALL
    SELECT x.branch_id, public.tax_local_date(t, x.adjusted_at, x.branch_id), 'performer_commission', -x.amount, true, 'commission_adjustment', x.id, NULL, NULL
      FROM public.commission_adjustments x JOIN public.commission_entitlements e ON e.tenant_id = x.tenant_id AND e.id = x.entitlement_id
      JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
     WHERE x.tenant_id = t AND x.adjusted_at >= v_lo AND x.adjusted_at < v_hi AND c.contribution_type = 'performer';
  END IF;

  -- K8 Konsultasi jadi pembelian: consultation visits (a consultation-fee decision exists) and those waived by a qualifying purchase on
  -- that visit (BILL-4); visit check-in local date, visit branch
  IF p_kpi = 'k8' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT v.branch_id, public.tax_local_date(t, v.checked_in_at, v.branch_id), d.dim, 1, false, 'visit', v.id, NULL, NULL
      FROM public.consultation_fees f JOIN public.visits v ON v.tenant_id = f.tenant_id AND v.id = f.visit_id
      CROSS JOIN LATERAL (SELECT 'consultation' UNION ALL SELECT 'purchase' WHERE f.state = 'waived' AND f.waiver = 'purchase') d(dim)
     WHERE f.tenant_id = t AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi;
  END IF;

  -- K9 Rencana dipilih: plan items recommended (not removed) by recommendation local date, plan item branch; count and value (the branch
  -- price effective at the recommendation, else the version's normal price, × quantity); selected = on a confirmed selection within
  -- 30 / 60 / 90 days
  IF p_kpi = 'k9' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    WITH r AS (
      SELECT p.id, p.branch_id, public.tax_local_date(t, p.created_at, p.branch_id) AS day,
             p.qty * coalesce((SELECT bp.price FROM public.branch_prices bp WHERE bp.tenant_id = p.tenant_id AND bp.branch_id = p.branch_id AND bp.item_id = cv.item_id
                                  AND bp.state = 'active' AND bp.effective_from <= p.created_at ORDER BY bp.effective_from DESC LIMIT 1), cv.normal_price) AS value,
             (SELECT min(public.tax_local_date(t, s.confirmed_at, p.branch_id)) FROM public.selection_items si
                JOIN public.selections s ON s.tenant_id = si.tenant_id AND s.id = si.selection_id AND s.confirmed_at IS NOT NULL
               WHERE si.tenant_id = p.tenant_id AND si.plan_item_id = p.id) AS sel_day
        FROM public.plan_items p JOIN public.catalog_versions cv ON cv.tenant_id = p.tenant_id AND cv.id = p.catalog_version_id
       WHERE p.tenant_id = t AND p.created_at >= v_lo AND p.created_at < v_hi AND p.removed_at IS NULL)
    SELECT r.branch_id, r.day, d.dim, d.amount, false, 'plan_item', r.id, NULL, NULL
      FROM r CROSS JOIN LATERAL (
        SELECT 'recommended_count', 1::bigint UNION ALL SELECT 'recommended_value', r.value
        UNION ALL SELECT 'selected_' || w || '_count', 1 FROM unnest(ARRAY[30,60,90]) w WHERE r.sel_day IS NOT NULL AND r.sel_day - r.day <= w
        UNION ALL SELECT 'selected_' || w || '_value', r.value FROM unnest(ARRAY[30,60,90]) w WHERE r.sel_day IS NOT NULL AND r.sel_day - r.day <= w) d(dim, amount);
  END IF;

  -- K10 / K11: visits of the canonical patient (merges followed); the first visit in the tenant is "new". K11: new patients of the period
  -- with a completed (closed) later visit within the SET-22 second-visit window in force at the first visit (D-06), first-visit branch.
  IF p_kpi IN ('k10','k11') THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    -- 0187: only the patients with a visit in the window, with every visit of theirs (the merged records too): the first visit and the
    -- earliest completed later day decide
    WITH p AS (SELECT DISTINCT public.patient_canonical(t, x.patient_id) AS cp FROM (
                 SELECT DISTINCT y.patient_id FROM public.visits y JOIN public.branches b ON b.tenant_id = y.tenant_id AND b.id = y.branch_id
                  WHERE y.tenant_id = t AND y.checked_in_at >= v_lo AND y.checked_in_at < v_hi AND (y.checked_in_at AT TIME ZONE b.timezone)::date BETWEEN p_from AND p_to) x),
         r AS (SELECT p.cp, p.cp AS pid FROM p WHERE public.patient_canonical(t, p.cp) = p.cp
               UNION ALL
               SELECT p.cp, m.merged_id FROM p JOIN public.patient_merges m ON m.tenant_id = t AND m.survivor_id = p.cp AND m.undone_at IS NULL),
         v AS (SELECT x.id, x.branch_id, x.checked_in_at, x.closed_at, (x.checked_in_at AT TIME ZONE b.timezone)::date AS day, r.cp
                 FROM r JOIN public.visits x ON x.tenant_id = t AND x.patient_id = r.pid JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id),
         o AS (SELECT v.*, row_number() OVER (PARTITION BY v.cp ORDER BY v.checked_in_at, v.id) AS n FROM v),
         s AS (SELECT o.cp, min(o.day) AS day FROM o WHERE o.n > 1 AND o.closed_at IS NOT NULL GROUP BY o.cp)
    SELECT o.branch_id, o.day, CASE WHEN o.n = 1 THEN 'new' ELSE 'returning' END, 1, false, 'visit', o.id, NULL, NULL FROM o WHERE p_kpi = 'k10' AND o.day BETWEEN p_from AND p_to
    UNION ALL
    SELECT o.branch_id, o.day, d.dim, 1, false, 'visit', o.id, NULL, NULL
      FROM o LEFT JOIN s ON s.cp = o.cp CROSS JOIN LATERAL (
        SELECT 'new' UNION ALL
        SELECT 'second_visit' WHERE s.day - o.day <= coalesce((public.setting_value_at('SET-22', NULL, o.checked_in_at) ->> 'kunjungan_kedua')::integer, 60)) d(dim)
     WHERE p_kpi = 'k11' AND o.n = 1 AND o.day BETWEEN p_from AND p_to;
  END IF;

  -- K12 Tidak datang / batal < 24 jam (Panel 2 decision 2 (b)): appointments by start local date, booking branch. Numerator = no_show + a
  -- cancel less than 24 hours before the start (fixed KPI window, not SET-10). Denominator = the appointments that stayed on the book: not
  -- rescheduled, not cancelled 24 hours or more before the start, not an expired hold (held).
  IF p_kpi = 'k12' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT ap.branch_id, public.tax_local_date(t, ap.starts_at, ap.branch_id), d.dim, 1, false, 'appointment', ap.id, NULL, NULL
      FROM public.appointments ap CROSS JOIN LATERAL (
        SELECT 'booked' UNION ALL
        SELECT 'no_show' WHERE ap.state = 'no_show' UNION ALL
        SELECT 'late_cancel' WHERE ap.state = 'cancelled') d(dim)
     WHERE ap.tenant_id = t AND ap.starts_at >= v_lo AND ap.starts_at < v_hi AND ap.state NOT IN ('rescheduled','held')
       AND NOT (ap.state = 'cancelled' AND ap.state_changed_at <= ap.starts_at - interval '24 hours');
  END IF;

  -- K14 Respons lead (Panel 2 decision 3 (a)): leads created inside the branch's opening hours (branch_is_open: weekly hours minus
  -- closures), by creation local date, lead branch; minutes to first response. Median and both on-time shares in `extra`: within 15 minutes
  -- (Appendix A literal) and within SET-20 (tenant SLA at creation). A lead without a branch or a response yet is counted as unanswered.
  -- r3 (review 3ba1bf52 F7) / r4 (re-review 3dcdb005 #2): amount = elapsed MICROSECONDS internally (timestamptz precision, lossless), so
  -- the thresholds compare exactly (<= 900 s, <= SET-20 × 60 s) and the median is taken before rounding; the public unit of the K14 amounts
  -- (by_dim / by_branch / rows) stays SECONDS (fraction kept), converted once at serialization; minutes only for display.
  IF p_kpi = 'k14' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, public.tax_local_date(t, l.created_at, l.branch_id), CASE WHEN l.first_response_at IS NULL THEN 'unanswered' ELSE 'answered' END,
           CASE WHEN l.first_response_at IS NULL THEN NULL ELSE (extract(epoch FROM l.first_response_at - l.created_at) * 1000000)::bigint END, false, 'lead', l.id,
           coalesce((public.setting_value_at('SET-20', NULL, l.created_at))::text, '15'), NULL
      FROM public.leads l WHERE l.tenant_id = t AND l.created_at >= v_lo AND l.created_at < v_hi AND l.branch_id IS NOT NULL AND public.branch_is_open(l.branch_id, l.created_at);
  END IF;

  -- K15 Utilisasi performer (Panel 2 decision 4 (b)): per performer and branch-local day, the union of booked intervals (appointments not
  -- cancelled, rescheduled, no-show or an expired hold) and executed intervals (finished counted executions), clipped to the day, ÷ rostered
  -- work minutes less breaks, leave dates excluded (target_scorecard's roster rule, 0103). Rows: dim `covered` / `rostered` minutes, grp1 =
  -- performer staff id. lazy: interval union in SQL per performer-day; a range_agg (PG14+) rewrite if it shows up in a measured read.
  -- r3 (review 3ba1bf52 F4/F6) / r4 (re-review 3dcdb005 #1): the roster is the branch's PERFORMERS only — a staff member for whom
  -- booking_eligible (0061: a role row without a named `assists` demotion, or a named performs / supervised row within the delegation
  -- floor) holds for at least one service version IN EFFECT on the shift's local date (from its activation, coalesce(decided_at,
  -- created_at), until the next active version's) of an item the branch offers (branch_services, the booking rule's offer; it keeps
  -- no history, so today's offer — lazy: a dated offer table if branch menus start changing mid-period). Idle eligible staff count; a
  -- staff member who only assists, a cashier or a manager is not performer capacity. Each row keeps its normalized minutes once;
  -- the contributing appointments / executions / shifts ride along as non-additive `refs` metadata.
  IF p_kpi = 'k15' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH perf AS (
      SELECT DISTINCT s.branch_id, s.staff_id, s.shift_date FROM public.staff_shifts s
        JOIN public.branches b ON b.tenant_id = s.tenant_id AND b.id = s.branch_id
       WHERE s.tenant_id = t AND s.shift_date BETWEEN p_from AND p_to
         AND EXISTS (SELECT 1 FROM public.branch_services bs
                       JOIN public.catalog_items i ON i.tenant_id = bs.tenant_id AND i.id = bs.item_id AND i.kind = 'service'
                       JOIN public.catalog_versions v ON v.tenant_id = bs.tenant_id AND v.item_id = bs.item_id AND v.state IN ('active','superseded')
                      WHERE bs.tenant_id = t AND bs.branch_id = s.branch_id
                        AND coalesce(v.decided_at, v.created_at) < ((s.shift_date + 1)::timestamp AT TIME ZONE b.timezone)
                        AND NOT EXISTS (SELECT 1 FROM public.catalog_versions nx
                                         WHERE nx.tenant_id = v.tenant_id AND nx.item_id = v.item_id AND nx.version > v.version AND nx.state IN ('active','superseded')
                                           AND coalesce(nx.decided_at, nx.created_at) <= (s.shift_date::timestamp AT TIME ZONE b.timezone))
                        AND public.booking_eligible(t, s.branch_id, v.id, v.category, s.staff_id))),
    iv AS (
      SELECT ap.branch_id, ap.performer_staff_id AS staff, ap.starts_at AS s, ap.ends_at AS e, 'appointment'::text AS sk, ap.id AS sid
        FROM public.appointments ap WHERE ap.tenant_id = t AND ap.starts_at < v_hi AND ap.ends_at >= v_lo AND ap.state IN ('booked','confirmed','arrived')
      UNION ALL
      SELECT e.branch_id, e.performer_staff_id, e.started_at, e.finished_at, 'treatment_execution', e.id
        FROM public.treatment_executions e WHERE e.tenant_id = t AND e.state = 'finished' AND e.counted AND e.finished_at > e.started_at
         AND e.started_at < v_hi AND e.finished_at >= v_lo),
    dd AS (
      SELECT iv.branch_id, iv.staff, iv.sk, iv.sid, d::date AS day,
             greatest(iv.s, (d::date)::timestamp AT TIME ZONE b.timezone) AS s,
             least(iv.e, ((d::date) + 1)::timestamp AT TIME ZONE b.timezone) AS e
        FROM iv JOIN public.branches b ON b.tenant_id = t AND b.id = iv.branch_id
        CROSS JOIN LATERAL generate_series((iv.s AT TIME ZONE b.timezone)::date, ((iv.e - interval '1 microsecond') AT TIME ZONE b.timezone)::date, interval '1 day') d
       WHERE (iv.s AT TIME ZONE b.timezone)::date <= p_to AND ((iv.e - interval '1 microsecond') AT TIME ZONE b.timezone)::date >= p_from),
    ord AS (SELECT dd.*, max(dd.e) OVER (PARTITION BY dd.branch_id, dd.staff, dd.day ORDER BY dd.s, dd.e ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prev_e FROM dd),
    grp AS (SELECT ord.*, sum(CASE WHEN ord.prev_e IS NULL OR ord.s > ord.prev_e THEN 1 ELSE 0 END)
                            OVER (PARTITION BY ord.branch_id, ord.staff, ord.day ORDER BY ord.s, ord.e ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS g FROM ord),
    merged AS (SELECT grp.branch_id, grp.staff, grp.day, min(grp.s) AS s, max(grp.e) AS e FROM grp GROUP BY grp.branch_id, grp.staff, grp.day, grp.g)
    SELECT m.branch_id, m.day, 'covered', (sum(extract(epoch FROM m.e - m.s)) / 60)::bigint, false, 'performer_day', NULL::uuid, m.staff::text, NULL::text,
           (SELECT jsonb_agg(DISTINCT jsonb_build_object('source_kind', d.sk, 'source_id', d.sid)) FROM dd d
             WHERE d.branch_id = m.branch_id AND d.staff = m.staff AND d.day = m.day)
      FROM merged m GROUP BY m.branch_id, m.day, m.staff
    UNION ALL
    SELECT s.branch_id, s.shift_date, 'rostered',
           sum(CASE WHEN s.kind = 'work' THEN 1 ELSE -1 END
               * (extract(epoch FROM public.roster_instant(s.shift_date, s.ends, b.timezone) - public.roster_instant(s.shift_date, s.starts, b.timezone)))::bigint / 60)::bigint,
           false, 'performer_day', NULL::uuid, s.staff_id::text, NULL::text,
           jsonb_agg(jsonb_build_object('source_kind', 'staff_shift', 'source_id', s.id) ORDER BY s.starts, s.id)
      FROM public.staff_shifts s JOIN public.branches b ON b.tenant_id = s.tenant_id AND b.id = s.branch_id
      JOIN perf ON perf.branch_id = s.branch_id AND perf.staff_id = s.staff_id AND perf.shift_date = s.shift_date
     WHERE s.tenant_id = t
       AND NOT EXISTS (SELECT 1 FROM public.staff_leave lv WHERE lv.tenant_id = s.tenant_id AND lv.staff_id = s.staff_id AND lv.cancelled_at IS NULL
                         AND s.shift_date BETWEEN lv.from_date AND lv.to_date)
     GROUP BY s.branch_id, s.shift_date, s.staff_id;
  END IF;

  -- K13 Konversi lead: leads by creation local date, lead branch; stages reached (booked, arrived, paid = converted); group 1 = source,
  -- group 2 = assignee staff id
  IF p_kpi = 'k13' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, public.tax_local_date(t, l.created_at, l.branch_id), d.dim, 1, false, 'lead', l.id, l.source, l.assignee_staff_id::text
      FROM public.leads l CROSS JOIN LATERAL (
        SELECT 'lead' UNION ALL SELECT 'booked' WHERE l.booked_at IS NOT NULL UNION ALL SELECT 'arrived' WHERE l.arrived_at IS NOT NULL
        UNION ALL SELECT 'paid' WHERE l.converted_at IS NOT NULL) d(dim)
     WHERE l.tenant_id = t AND l.created_at >= v_lo AND l.created_at < v_hi;
  END IF;

  -- K16 Lampiran produk: visits with a finished counted treatment, and those with a product line on an issued invoice of the visit
  IF p_kpi = 'k16' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT v.branch_id, public.tax_local_date(t, v.checked_in_at, v.branch_id), d.dim, 1, false, 'visit', v.id, NULL, NULL
      FROM public.visits v CROSS JOIN LATERAL (
        SELECT 'treatment_visit' UNION ALL
        SELECT 'with_product' WHERE EXISTS (
          SELECT 1 FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
            JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id
           WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND ci.kind = 'product')) d(dim)
     WHERE v.tenant_id = t AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi
       AND EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id
                                         AND e.state = 'finished' AND e.counted);
  END IF;

  -- K17 Komisi terutang (Panel 2 decision 5 (a); r3 review 3ba1bf52 F3, Sol 2026-11-20): owed at p_to from DATED movements, the
  -- commission_payable roll-forward (0121): entitlements (accrued_at) + adjustments (adjusted_at) + the net actually paid, signed negative,
  -- dated payout_batches.paid_at (payout_batch_lines.net_payable — carry-forward and staff receivables already inside the batch line, never
  -- subtracted again). dims accrued / adjusted / paid_net are money and sum to the owed total. The batches' CURRENT workflow state is not
  -- history (a rejection deletes a batch's items, 0102), so it is reported apart in extra.current_workflow (gross rupiah as of now,
  -- informational, never part of owed). grp1 = staff id, grp2 = contribution type (paid_net: '-', a batch line has none).
  IF p_kpi = 'k17' THEN
    -- 0187: refs carries the state of the row's batch now (extra.current_workflow). Without p_detail one row per (branch, part, staff, type,
    -- batch state) is kept, dated p_to for the period and the day before p_from for everything earlier.
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH x AS (
      SELECT e.branch_id, (e.accrued_at AT TIME ZONE b.timezone)::date AS day, 'accrued' AS dim, e.amount, 'commission_entitlement' AS sk, e.id AS sid,
             e.staff_id, c.contribution_type AS ct, pb.state
        FROM public.commission_entitlements e JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
        JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
        LEFT JOIN public.payout_batch_items bi ON bi.tenant_id = e.tenant_id AND bi.entitlement_id = e.id
        LEFT JOIN public.payout_batches pb ON pb.tenant_id = bi.tenant_id AND pb.id = bi.batch_id
       WHERE e.tenant_id = t AND e.amount <> 0 AND e.accrued_at < v_hi
      UNION ALL
      SELECT ad.branch_id, (ad.adjusted_at AT TIME ZONE b.timezone)::date, 'adjusted', ad.amount, 'commission_adjustment', ad.id, ad.staff_id, c.contribution_type, pb.state
        FROM public.commission_adjustments ad JOIN public.commission_entitlements e ON e.tenant_id = ad.tenant_id AND e.id = ad.entitlement_id
        JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
        JOIN public.branches b ON b.tenant_id = ad.tenant_id AND b.id = ad.branch_id
        LEFT JOIN public.payout_batch_items bi ON bi.tenant_id = ad.tenant_id AND bi.adjustment_id = ad.id
        LEFT JOIN public.payout_batches pb ON pb.tenant_id = bi.tenant_id AND pb.id = bi.batch_id
       WHERE ad.tenant_id = t AND ad.amount <> 0 AND ad.adjusted_at < v_hi
      UNION ALL
      SELECT NULL::uuid, public.tax_local_date(t, pb.paid_at, NULL), 'paid_net', -l.net_payable, 'payout_batch', pb.id, l.staff_id, NULL, NULL
        FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
       WHERE pb.tenant_id = t AND pb.state = 'paid' AND l.net_payable > 0)
    SELECT x.branch_id, x.day, x.dim, x.amount, true, x.sk, x.sid, x.staff_id::text, x.ct, to_jsonb(x.state) FROM x WHERE p_detail AND x.day <= p_to
    UNION ALL
    SELECT x.branch_id, CASE WHEN x.day >= p_from THEN p_to ELSE p_from - 1 END, x.dim, sum(x.amount)::bigint, true, NULL, NULL, x.staff_id::text, x.ct, to_jsonb(x.state)
      FROM x WHERE NOT p_detail AND x.day <= p_to GROUP BY x.branch_id, CASE WHEN x.day >= p_from THEN p_to ELSE p_from - 1 END, x.dim, x.staff_id, x.ct, x.state;
  END IF;

  -- K18 Risiko stok: now (dated p_to) — items whose fit quantity is below the branch minimum; fit batches expiring within the branch's
  -- SET-27 warning days; and, in the period, count lines with a variance on applied counts (by close local date)
  IF p_kpi = 'k18' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, p_to, 'below_min', 1, false, 'stock_item', l.item_id, NULL, NULL
      FROM public.stock_levels l
     WHERE l.tenant_id = t AND l.min_qty IS NOT NULL
       AND coalesce((SELECT sum(public.stock_fit_qty(b, v_now)) FROM public.stock_batches b
                      WHERE b.tenant_id = l.tenant_id AND b.branch_id = l.branch_id AND b.item_id = l.item_id), 0) < l.min_qty
    UNION ALL
    SELECT b.branch_id, p_to, 'expiring', 1, false, 'stock_batch', b.id, NULL, NULL
      FROM public.stock_batches b
     WHERE b.tenant_id = t AND b.quantity > 0 AND public.stock_unfit_reason(b, v_now) IS NULL
       AND b.expiry <= public.stock_local_date(t, b.branch_id, v_now)
                       + public.stock_expiry_days(t, b.branch_id, v_now)
    UNION ALL
    SELECT x.branch_id, public.tax_local_date(t, c.closed_at, c.branch_id), 'variance', 1, false, 'stock_count_line', x.id, NULL, NULL
      FROM public.stock_count_lines x JOIN public.stock_counts c ON c.tenant_id = x.tenant_id AND c.id = x.count_id
     WHERE x.tenant_id = t AND c.state = 'applied' AND c.closed_at >= v_lo AND c.closed_at < v_hi AND x.counted_qty IS NOT NULL AND x.counted_qty <> x.system_qty;
  END IF;

  -- the period (K4, K5 and K17 rows are a stock at p_to; K18's current rows are dated p_to) and the branch view
  IF p_kpi = 'k17' THEN  -- earned in the period: gross + adjustments with their date inside it (target_scorecard's commission_net)
    v_extra := jsonb_build_object('earned_net', (SELECT coalesce(sum(f.amount), 0)::bigint FROM pg_temp.dash_f f WHERE f.day BETWEEN p_from AND p_to
                                                   AND f.dim IN ('accrued','adjusted') AND (a.branch_id IS NULL OR f.branch_id = a.branch_id)),
      -- informational: gross rupiah of the entitlements / adjustments up to p_to by their batch's state NOW (not history; not owed)
      'current_workflow', (SELECT jsonb_build_object('as_of', v_now,
          'accrued', coalesce(sum(f.amount) FILTER (WHERE f.refs IS NULL OR f.refs #>> '{}' = 'draft'), 0)::bigint,
          'pending_approval', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'pending_approval'), 0)::bigint,
          'approved', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'approved'), 0)::bigint,
          'paid', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'paid'), 0)::bigint)
        FROM pg_temp.dash_f f
       WHERE f.dim IN ('accrued','adjusted') AND f.day <= p_to AND (a.branch_id IS NULL OR f.branch_id = a.branch_id)));
  END IF;
  DELETE FROM pg_temp.dash_f f WHERE NOT (f.day BETWEEN p_from AND p_to OR p_kpi IN ('k4','k5','k17') AND f.day <= p_to)
                                  OR a.branch_id IS NOT NULL AND f.branch_id IS DISTINCT FROM a.branch_id;
  IF p_kpi = 'k14' THEN
    v_extra := (SELECT jsonb_build_object('leads', count(*), 'answered', count(f.amount),
                  'median_minutes', round((percentile_cont(0.5) WITHIN GROUP (ORDER BY f.amount) FILTER (WHERE f.amount IS NOT NULL) / 60000000.0)::numeric, 1),
                  'within_15m', count(*) FILTER (WHERE f.amount <= 900000000), 'within_sla', count(*) FILTER (WHERE f.amount <= f.grp1::bigint * 60000000),
                  'sla_minutes', (public.setting_value_at('SET-20', NULL, v_now))::integer)
                  FROM pg_temp.dash_f f)
              -- r4 (#3): within_sla is per lead against the SET-20 in effect at its entry; sla_mix says which thresholds the count mixes
              -- (sla_minutes is today's setting only, never the label of the historical count)
              || jsonb_build_object('sla_mix', coalesce((SELECT jsonb_agg(jsonb_build_object('minutes', x.m, 'leads', x.n, 'within', x.w) ORDER BY x.m) FROM (
                   SELECT f.grp1::integer m, count(*) n, count(*) FILTER (WHERE f.amount <= f.grp1::bigint * 60000000) w FROM pg_temp.dash_f f GROUP BY 1) x), '[]'::jsonb));
  ELSIF p_kpi = 'k15' THEN
    v_extra := (SELECT jsonb_build_object('covered_minutes', coalesce(sum(f.amount) FILTER (WHERE f.dim = 'covered'), 0)::bigint,
                  'rostered_minutes', coalesce(sum(f.amount) FILTER (WHERE f.dim = 'rostered'), 0)::bigint) FROM pg_temp.dash_f f);
  ELSIF p_kpi = 'k4' THEN
    v_extra := jsonb_build_object('undated_cancellations', (SELECT count(*) FROM pg_temp.dash_f f WHERE f.dim = 'undated'),
                                  'complete', NOT EXISTS (SELECT 1 FROM pg_temp.dash_f f WHERE f.dim = 'undated'));
    IF EXISTS (SELECT 1 FROM pg_temp.dash_f f WHERE f.dim = 'undated') THEN TRUNCATE pg_temp.dash_f; END IF;  -- never a partial total or aging
  ELSIF p_kpi = 'k12' THEN
    v_extra := (SELECT jsonb_build_object('booked', count(*) FILTER (WHERE f.dim = 'booked'), 'failed', count(*) FILTER (WHERE f.dim <> 'booked')) FROM pg_temp.dash_f f);
  END IF;
  RETURN jsonb_build_object(
    'kpi', p_kpi, 'from', p_from, 'to', p_to, 'branch_id', a.branch_id, 'as_of', v_now, 'extra', v_extra,
    'total', (SELECT sum(f.amount) FILTER (WHERE f.money) FROM pg_temp.dash_f f),
    'by_dim', coalesce((SELECT jsonb_object_agg(x.dim, x.s) FROM (SELECT f.dim, CASE WHEN p_kpi = 'k14' THEN trim_scale(sum(f.amount) / 1000000.0) ELSE sum(f.amount) END s FROM pg_temp.dash_f f GROUP BY f.dim) x), '{}'::jsonb),
    'by_branch', coalesce((SELECT jsonb_object_agg(y.k, y.d) FROM (
        SELECT coalesce(x.branch_id::text, '-') k, jsonb_object_agg(x.dim, x.s) d
          FROM (SELECT f.branch_id, f.dim, CASE WHEN p_kpi = 'k14' THEN trim_scale(sum(f.amount) / 1000000.0) ELSE sum(f.amount) END s FROM pg_temp.dash_f f GROUP BY f.branch_id, f.dim) x GROUP BY x.branch_id) y), '{}'::jsonb),
    'by_grp1', coalesce((SELECT jsonb_object_agg(y.k, y.d) FROM (
        SELECT x.grp1 k, jsonb_object_agg(x.dim, x.s) d
          FROM (SELECT f.grp1, f.dim, sum(f.amount)::bigint s FROM pg_temp.dash_f f WHERE f.grp1 IS NOT NULL AND p_kpi IN ('k13','k15','k17') GROUP BY f.grp1, f.dim) x GROUP BY x.grp1) y), '{}'::jsonb),
    'by_grp2', coalesce((SELECT jsonb_object_agg(y.k, y.d) FROM (
        SELECT x.grp2 k, jsonb_object_agg(x.dim, x.s) d
          FROM (SELECT coalesce(f.grp2, '-') grp2, f.dim, sum(f.amount)::bigint s FROM pg_temp.dash_f f WHERE p_kpi IN ('k13','k17') GROUP BY 1, f.dim) x GROUP BY x.grp2) y), '{}'::jsonb),
    'rows', CASE WHEN p_detail THEN coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', f.branch_id, 'day', f.day, 'dim', f.dim, 'amount', CASE WHEN p_kpi = 'k14' THEN trim_scale(f.amount / 1000000.0) ELSE f.amount END,
                                                                                  'source_kind', f.source_kind, 'source_id', f.source_id)
                                                          || CASE WHEN p_kpi = 'k15' THEN jsonb_build_object('grp1', f.grp1, 'refs', coalesce(f.refs, '[]'::jsonb)) ELSE '{}'::jsonb END
                                                        ORDER BY f.day, f.dim, f.grp1, f.source_id) FROM pg_temp.dash_f f), '[]'::jsonb) END);
END
$$;
