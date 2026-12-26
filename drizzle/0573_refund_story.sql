-- 0573_refund_story: r-cash (AU-money-10, 13, 14, 22)
-- A refund and a void say who asked, who decided and who paid; a withdrawn refund keeps who withdrew it (refunds.withdrawn_by, _as, _at; an older one has none).
-- New: refund_list (state, search, pages of 50; the list had no end), staff_as (name and role of a step). Replaced from their newest bodies: refund_get and
-- kasir_invoice_get (0529: only more fields), refund_withdraw (0249: writes the person), refund_invoice_search (0393: the total without the items taken off, as on the bill).
-- Expand only. Rollback: put the bodies of 0529, 0249 and 0393 back, drop refund_list and staff_as; the three columns may stay.
ALTER TABLE public.refunds ADD COLUMN withdrawn_by uuid, ADD COLUMN withdrawn_as text, ADD COLUMN withdrawn_at timestamptz;--> statement-breakpoint
ALTER TABLE public.refunds ADD CONSTRAINT refunds_withdrawn_by_fk FOREIGN KEY (tenant_id, withdrawn_by) REFERENCES public.staff (tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.refunds ADD CONSTRAINT refunds_withdrawn_check CHECK ((withdrawn_by IS NULL) = (withdrawn_at IS NULL) AND (withdrawn_by IS NULL) = (withdrawn_as IS NULL)
  AND (withdrawn_by IS NULL OR failure_code = 'withdrawn') AND (withdrawn_as IS NULL OR withdrawn_as IN ('owner','manager','fo_cashier','finance')));--> statement-breakpoint
GRANT SELECT (withdrawn_by, withdrawn_as, withdrawn_at) ON public.refunds TO clinic_app;--> statement-breakpoint
GRANT SELECT (withdrawn_by, withdrawn_as, withdrawn_at) ON public.refunds TO clinic_operator;--> statement-breakpoint
CREATE INDEX refunds_open_idx ON public.refunds (tenant_id, branch_id, requested_at) WHERE state IN ('requested','approved');--> statement-breakpoint
CREATE INDEX refunds_requested_idx ON public.refunds (tenant_id, requested_at DESC);--> statement-breakpoint
CREATE INDEX invoice_line_take_offs_refund_idx ON public.invoice_line_take_offs (tenant_id, refund_id) WHERE refund_id IS NOT NULL;--> statement-breakpoint

CREATE FUNCTION public.staff_as(p_tenant uuid, p_staff uuid, p_role text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('name', s.display_name, 'role', p_role) FROM public.staff s WHERE s.tenant_id = p_tenant AND s.id = p_staff
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_as(uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.refund_get(p_refund uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  r public.refunds;
  g record;
  f public.consultation_fees;
  v_open boolean;
  ap public.approvals;
BEGIN
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.id = p_refund;
  IF r.id IS NULL OR a.branch_id IS NOT NULL AND r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: refund not found' USING ERRCODE = 'P0002';
  END IF;
  v_open := r.state IN ('requested','approved') AND r.destination = 'cash' AND r.cause IS NOT NULL;
  IF v_open THEN
    SELECT * INTO g FROM public.refund_legs(r.tenant_id, r.patient_id, r.invoice_line_id, r.amount, r.cause);
    IF r.by_paylater THEN
      g.money := r.amount; g.cash := 0;
    END IF;
    IF r.invoice_line_id IS NOT NULL AND r.cause = 'patient' THEN
      f := public.consultation_recharge_due(r.tenant_id, r.invoice_line_id, r.amount);
    END IF;
    g.money := greatest(0, least(g.money, r.amount - least(coalesce(f.fee_amount, 0), r.amount)));
    g.cash := least(g.cash, g.money);
  ELSE
    SELECT -b.amount AS money, r.paid_cash AS cash INTO g FROM public.balance_entries b WHERE b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id;
  END IF;
  SELECT * INTO ap FROM public.approvals x WHERE x.tenant_id = r.tenant_id AND x.id = r.approval_id;
  RETURN jsonb_build_object('id', r.id, 'branch_id', r.branch_id, 'patient', public.kasir_patient_json(r.tenant_id, r.patient_id, a.role = 'auditor'),
    'invoice_id', r.invoice_id, 'invoice', (SELECT i.number FROM public.invoices i WHERE i.tenant_id = r.tenant_id AND i.id = r.invoice_id),
    'item', (SELECT cv.name FROM public.invoice_lines l JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id WHERE l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id),
    'amount', r.amount, 'destination', r.destination, 'state', r.state, 'cause', r.cause, 'kind', r.kind, 'returned_quantity', r.returned_quantity, 'goods_left', r.goods_left,
    'reason', CASE WHEN a.role = 'auditor' THEN NULL ELSE r.reason END, 'approval_id', r.approval_id, 'requested_at', r.requested_at, 'paid_at', r.paid_at, 'failure_code', r.failure_code,
    'paid_method', r.paid_method, 'by_paylater', coalesce(r.by_paylater, false), 'provider_method', CASE WHEN r.by_paylater THEN public.provider_method(r.tenant_id, r.invoice_line_id, r.patient_id) END, 'money', g.money, 'cash', g.cash, 'fee', CASE WHEN v_open THEN least(coalesce(f.fee_amount, 0), r.amount) END,
    -- 0573: who did each step; the auditor reads the names, not the words
    'requested_by', public.staff_as(r.tenant_id, r.requested_by, r.requested_as),
    'decision', CASE WHEN ap.state IN ('approved','rejected','cancelled') THEN jsonb_build_object('by', public.staff_as(ap.tenant_id, ap.decided_by, ap.decided_as), 'at', ap.decided_at, 'state', ap.state,
                                                                               'reason', CASE WHEN a.role = 'auditor' THEN NULL ELSE ap.decision_reason END) END,
    'paid_by', public.staff_as(r.tenant_id, r.paid_by, r.paid_as), 'withdrawn_by', public.staff_as(r.tenant_id, r.withdrawn_by, r.withdrawn_as), 'withdrawn_at', r.withdrawn_at,
    'paid_reference', CASE WHEN a.role = 'auditor' THEN NULL ELSE r.paid_details ->> 'reference' END,
    'covered', coalesce((SELECT o.covered_amount FROM public.invoice_line_take_offs o WHERE o.tenant_id = r.tenant_id AND o.refund_id = r.id), 0),
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = r.tenant_id AND b.id = r.branch_id),
    'account', (SELECT jsonb_build_object('bank', c.bank, 'last4', c.last4) || CASE WHEN a.role IN ('owner','manager','finance') THEN jsonb_build_object('holder', c.holder, 'number', c.number) ELSE '{}'::jsonb END
                  FROM public.refund_accounts c WHERE c.tenant_id = r.tenant_id AND c.refund_id = r.id AND a.role <> 'auditor'));
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.refund_withdraw(p_refund uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  r public.refunds;
BEGIN
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.id = p_refund FOR UPDATE;
  IF r.id IS NULL OR a.branch_id IS NOT NULL AND r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: refund not found' USING ERRCODE = 'P0002';
  END IF;
  IF r.state = 'failed' AND r.failure_code = 'withdrawn' THEN
    RETURN jsonb_build_object('refund_id', r.id, 'state', r.state);
  END IF;
  IF r.state <> 'approved' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund %', r.state USING ERRCODE = '55000';
  END IF;
  UPDATE public.refunds SET state = 'failed', failure_code = 'withdrawn', withdrawn_by = a.staff_id, withdrawn_as = a.role, withdrawn_at = clock_timestamp() WHERE tenant_id = r.tenant_id AND id = r.id;
  PERFORM public.audit_append('money_correction', 'refund', r.id, 'success', 'refund_withdrawn');
  RETURN jsonb_build_object('refund_id', r.id, 'state', 'failed');
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.kasir_invoice_get(p_invoice uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  i public.invoices;
  v_mask boolean := a.role = 'auditor';
  v_at timestamptz := clock_timestamp();
  c public.payment_port_configs;
  v_port boolean;
  v_prod_mock boolean;
  v_bal bigint;
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  v_bal := CASE WHEN i.patient_id IS NULL THEN 0 ELSE public.balance_of(i.tenant_id, i.patient_id) END;
  c := public.payment_port_of(i.tenant_id);
  v_port := public.payment_port_usable(c);
  -- BILL-29, scenario PR-68: a production tenant whose port is the mock is not offered QRIS, VA or link at all.
  v_prod_mock := c.id IS NOT NULL AND c.provider = 'mock' AND public.payment_deploy_env() = 'production';
  RETURN public.kasir_invoice_row(i, v_mask) || jsonb_build_object(
    'branch', (SELECT jsonb_build_object('id', b.id, 'name', b.name) FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id),
    'is_pkp_at_issue', i.is_pkp_at_issue, 'patient_balance', CASE WHEN v_mask OR i.patient_id IS NULL THEN NULL ELSE v_bal END, 'voided_at', i.voided_at, 'role', a.role,
    'can_pay', a.role IN ('owner','manager','fo_cashier','finance'),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'item_id', l.item_id, 'name', cv.name, 'quantity', l.quantity, 'unit_price', l.unit_price,
                                 'discount', l.discount, 'discount_kind', l.discount_kind,
                                 'discount_requested', (SELECT ap.amount_rupiah FROM public.approvals ap WHERE ap.tenant_id = l.tenant_id AND ap.id = l.discount_approval_id AND ap.state = 'pending'),
                                 'promo_code', (SELECT pc.code FROM public.promo_usages pu JOIN public.promo_codes pc ON pc.tenant_id = pu.tenant_id AND pc.id = pu.promo_id
                                                 WHERE pu.tenant_id = l.tenant_id AND pu.invoice_line_id = l.id AND pu.release_code IS DISTINCT FROM 'removed'),
                                 'line_total', l.line_total, 'tax_category', l.tax_category, 'vat_amount', l.vat_amount,
                                 'vat_recognised', l.vat_recognised_amount, 'paid', public.kasir_line_paid(l.tenant_id, l.id), 'plan_item_id', l.plan_item_id,
                                 'dispensing', (SELECT jsonb_build_object('id', d.id, 'state', d.state) FROM public.dispensings d WHERE d.tenant_id = l.tenant_id AND d.invoice_line_id = l.id
                                                 ORDER BY (d.state IN ('queued','prepared')) DESC, d.part DESC LIMIT 1))
                                 ORDER BY l.created_at, l.id)
                         FROM public.invoice_lines l JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
                        WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id), '[]'::jsonb),
    'receipts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'number', r.number, 'total', r.total, 'issued_at', r.issued_at, 'is_simulated', r.is_simulated,
                                    'cancelled', EXISTS (SELECT 1 FROM public.payment_cancellations x WHERE x.tenant_id = r.tenant_id AND x.receipt_id = r.id AND x.state = 'approved'),
                                    'payments', (SELECT jsonb_agg(jsonb_build_object('seq', y.seq, 'method', y.method, 'first_method', CASE WHEN y.method <> y.first_method THEN y.first_method END, 'amount', y.amount, 'change', y.change_given, 'instalment_months', y.details ->> 'instalment_months', 'provider', CASE WHEN y.method IN ('paylater','voucher') THEN y.details ->> 'provider' END) ORDER BY y.seq)
                                                   FROM public.payments_now y WHERE y.tenant_id = r.tenant_id AND y.receipt_id = r.id AND y.reverses_payment_id IS NULL)) ORDER BY r.issued_at, r.id)
                            FROM public.receipts r WHERE r.tenant_id = i.tenant_id AND r.invoice_id = i.id), '[]'::jsonb),
    -- QRIS, VA and link: available through a usable port with the channel (QRIS also enabled in SET-14); VA listed only
    -- for a provisioned port that has it (r2 F-4); none of them in production with the mock. HYG-AUDIT-35: manual QRIS (a static sticker,
    -- confirmed in the merchant app, no port) follows the SET-14 QRIS switch and is offered with or without a port.
    'tenders', (SELECT jsonb_agg(jsonb_build_object('method', m.k, 'available', m.ok, 'blocked', m.why) ORDER BY m.o) FROM (VALUES
        (1, 'cash', public.kasir_method_enabled('cash', v_at), CASE WHEN NOT public.kasir_method_enabled('cash', v_at) THEN 'method_disabled' END),
        (2, 'qris', v_port AND 'qris' = ANY (c.channels) AND public.kasir_method_enabled('qris', v_at),
            CASE WHEN NOT v_port OR NOT 'qris' = ANY (coalesce(c.channels, '{}')) THEN 'payment_port' WHEN NOT public.kasir_method_enabled('qris', v_at) THEN 'method_disabled' END),
        (3, 'qris_manual', public.kasir_method_enabled('qris_manual', v_at), CASE WHEN NOT public.kasir_method_enabled('qris_manual', v_at) THEN 'method_disabled' END),
        (4, 'edc', public.kasir_method_enabled('edc', v_at), CASE WHEN NOT public.kasir_method_enabled('edc', v_at) THEN 'method_disabled' END),
        (5, 'transfer', public.kasir_method_enabled('transfer', v_at), CASE WHEN NOT public.kasir_method_enabled('transfer', v_at) THEN 'method_disabled' END),
        (6, 'va', v_port AND 'va' = ANY (c.channels), NULL),
        (7, 'payment_link', v_port AND 'payment_link' = ANY (coalesce(c.channels, '{}')), CASE WHEN NOT (v_port AND 'payment_link' = ANY (coalesce(c.channels, '{}'))) THEN 'payment_port' END),
        (8, 'balance', i.patient_id IS NOT NULL AND v_bal > 0 AND public.kasir_method_enabled('balance', v_at),
            CASE WHEN NOT public.kasir_method_enabled('balance', v_at) THEN 'method_disabled' WHEN i.patient_id IS NULL OR v_bal = 0 THEN 'balance' END),
        (9, 'paylater', public.kasir_method_enabled('paylater', v_at), NULL),
        (10, 'voucher', public.kasir_method_enabled('voucher', v_at), NULL)) m(o, k, ok, why)
      WHERE (m.k NOT IN ('paylater','voucher') OR m.ok) AND NOT (v_prod_mock AND m.k IN ('qris','va','payment_link')) AND NOT (m.k = 'va' AND NOT (v_port AND 'va' = ANY (coalesce(c.channels, '{}'))))),
    'port', CASE WHEN v_port THEN jsonb_build_object('provider', c.provider, 'simulated', c.provider = 'mock') END,
    'charges', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'channel', x.channel, 'amount', x.amount, 'state', x.state, 'order_ref', x.order_ref,
                                   'expires_at', x.expires_at, 'is_simulated', x.is_simulated, 'review_flag', x.review_flag, 'balance_pending', x.balance_pending,
                                   'receipt_id', x.receipt_id) ORDER BY x.created_at DESC, x.id)
                           FROM public.payment_charges x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id), '[]'::jsonb),
    'void', (SELECT jsonb_build_object('approval_id', ap.id, 'state', ap.state, 'requested_at', ap.requested_at,
                                       'reason', CASE WHEN v_mask THEN NULL ELSE ap.request_reason END,
                                       -- 0573: who asked, who decided and why
                                       'requested_by', public.staff_as(ap.tenant_id, ap.requested_by, ap.requested_as), 'decided_by', public.staff_as(ap.tenant_id, ap.decided_by, ap.decided_as),
                                       'decided_at', ap.decided_at, 'decision_reason', CASE WHEN v_mask THEN NULL ELSE ap.decision_reason END)
               FROM public.approvals ap WHERE ap.tenant_id = i.tenant_id AND ap.type = 'invoice_void' AND ap.subject_id = i.id
              ORDER BY ap.requested_at DESC LIMIT 1));
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.refund_invoice_search(p_query text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  v_q text := nullif(lower(btrim(p_query)), '');
BEGIN
  IF char_length(v_q) > 100 THEN RAISE EXCEPTION 'ERR_INVALID_INPUT: query' USING ERRCODE = '22023'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'number', x.number, 'total', x.total, 'patient', x.patient, 'issued_at', x.issued_at, 'branch', x.branch) ORDER BY x.issued_at DESC, x.id)
    FROM (SELECT i.id, i.number, i.issued_at, b.name AS branch, (public.kasir_invoice_row(i, false) ->> 'total')::bigint AS total, public.kasir_patient_json(i.tenant_id, i.patient_id, a.role = 'auditor') AS patient
            FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
            JOIN public.branches b ON b.tenant_id = i.tenant_id AND b.id = i.branch_id
            JOIN public.patients pt ON pt.tenant_id = i.tenant_id AND pt.id = i.patient_id
           WHERE i.tenant_id = a.tenant_id AND i.state = 'issued' AND NOT i.consultation AND (a.branch_id IS NULL OR i.branch_id = a.branch_id)
             AND (v_q IS NULL OR strpos(lower(i.number), v_q) > 0 OR strpos(lower(pt.mrn), v_q) > 0 OR (a.role <> 'auditor' AND strpos(lower(pt.full_name), v_q) > 0))
           GROUP BY i.id, b.name
          HAVING sum(greatest(0, public.kasir_line_paid(i.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(i.tenant_id, l.id))) > 0
           ORDER BY i.issued_at DESC, i.id LIMIT 31) x), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- The refunds, payouts and clinic-side DP refunds a reader of the cashier may see: what still has to be done first (oldest first), then the newest. p_state: requested, approved,
-- paid, failed or null; p_query: patient, No. RM or bill number (the auditor by number only). `open_since` counts what is late, `to_pay` what is approved and not paid yet: both
-- without the filter and the search. One page of 50.
CREATE FUNCTION public.refund_list(p_branch uuid, p_state text, p_query text, p_page integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
  q text := nullif(lower(btrim(coalesce(p_query, ''))), '');
  v_mask boolean := a.role = 'auditor';
  v_page integer := greatest(1, coalesce(p_page, 1));
  v_people uuid[];
  v_total integer;
  v_rows jsonb;
BEGIN
  IF p_state IS NOT NULL AND p_state NOT IN ('requested','approved','paid','failed') OR char_length(q) NOT BETWEEN 2 AND 80 OR v_page > 10000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund_list' USING ERRCODE = '22023';
  END IF;
  IF q IS NOT NULL AND NOT v_mask THEN
    v_people := ARRAY(SELECT pt.id FROM public.patients pt WHERE pt.tenant_id = a.tenant_id AND (strpos(lower(pt.full_name), q) > 0 OR strpos(lower(pt.mrn), q) > 0));
    v_people := v_people || ARRAY(SELECT m.merged_id FROM public.patient_merges m WHERE m.tenant_id = a.tenant_id AND m.undone_at IS NULL AND m.survivor_id = ANY (v_people));
  END IF;
  WITH x AS (
    SELECT r.id, 'refund' AS src, r.branch_id, r.patient_id, r.invoice_id, r.amount, r.state, r.requested_at FROM public.refunds r
     WHERE r.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR r.branch_id = a.branch_id) AND (p_state IS NULL OR r.state = p_state)
    UNION ALL
    SELECT d.id, 'deposit', d.branch_id, d.patient_id, NULL, d.amount, 'paid', d.decided_at FROM public.booking_deposits d
     WHERE d.tenant_id = a.tenant_id AND d.state = 'refunded' AND (a.branch_id IS NULL OR d.branch_id = a.branch_id) AND (p_state IS NULL OR p_state = 'paid')
  ), hit AS (
    SELECT x.*, x.state IN ('requested','approved') AS waits FROM x
     WHERE q IS NULL OR x.patient_id = ANY (v_people)
        OR EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = a.tenant_id AND i.id = x.invoice_id AND strpos(lower(i.number), q) > 0)
  ), page AS (
    SELECT row_number() OVER (ORDER BY h.waits DESC, CASE WHEN h.waits THEN h.requested_at END, h.requested_at DESC, h.id) AS o, h.* FROM hit h
     ORDER BY o LIMIT 50 OFFSET (v_page - 1) * 50
  )
  SELECT (SELECT count(*) FROM hit),
         (SELECT jsonb_agg(jsonb_build_object('id', p.id, 'kind', CASE WHEN p.src = 'deposit' THEN 'deposit' WHEN f.kind = 'balance' THEN 'payout' ELSE 'line' END, 'cause', f.cause, 'type', f.kind,
                   'patient', public.kasir_patient_json(a.tenant_id, p.patient_id, v_mask), 'invoice', (SELECT i.number FROM public.invoices i WHERE i.tenant_id = a.tenant_id AND i.id = p.invoice_id),
                   'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p.branch_id), 'amount', p.amount, 'destination', coalesce(f.destination, 'cash'),
                   'state', p.state, 'failure_code', f.failure_code, 'requested_at', p.requested_at,
                   'covered', coalesce((SELECT o.covered_amount FROM public.invoice_line_take_offs o WHERE o.tenant_id = a.tenant_id AND o.refund_id = f.id), 0)) ORDER BY p.o)
            FROM page p LEFT JOIN public.refunds f ON p.src = 'refund' AND f.tenant_id = a.tenant_id AND f.id = p.id)
    INTO v_total, v_rows;
  RETURN jsonb_build_object('total', v_total, 'page', v_page, 'rows', coalesce(v_rows, '[]'::jsonb),
    'open_since', coalesce((SELECT jsonb_agg(jsonb_build_object('at', r.requested_at, 'tz', b.timezone)) FROM public.refunds r JOIN public.branches b ON b.tenant_id = r.tenant_id AND b.id = r.branch_id
                             WHERE r.tenant_id = a.tenant_id AND r.state IN ('requested','approved') AND (a.branch_id IS NULL OR r.branch_id = a.branch_id)), '[]'::jsonb),
    'to_pay', (SELECT count(*) FROM public.refunds r WHERE r.tenant_id = a.tenant_id AND r.state = 'approved' AND (a.branch_id IS NULL OR r.branch_id = a.branch_id)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.refund_list(uuid, text, text, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.refund_list(uuid, text, text, integer) TO clinic_app;
