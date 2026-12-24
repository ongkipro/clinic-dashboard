-- 0301_ledger_review_bank_tax: r-ledger
-- Money: REVIEW_REQUIRED. Expand-only: four function bodies, no table, no row changed. Outside review of the ledger, second part (REVIEW-r-ledger.md of the working notes).
-- coretax_status (from 0261): the refund of a bill with its own tax invoice was missing in the month of the bill, so a difference showed that did not exist
CREATE OR REPLACE FUNCTION public.coretax_status(p_period text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance','auditor']);
  t public.tenants;
  v_block text;
  v_tin text;
  rt record; rr record; rp record;
  v_own jsonb;
  v_own_vat numeric;
  v_recorded numeric;
BEGIN
  IF p_period IS NULL OR p_period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO t FROM public.tenants x WHERE x.id = a.tenant_id;
  v_block := public.coretax_block(a.tenant_id, p_period);
  v_tin := coalesce(public.coretax_tin(t.npwp), '0000000000000000');
  SELECT * INTO rt FROM public.coretax_doc_retail(a.tenant_id, v_tin, p_period);
  SELECT * INTO rr FROM public.coretax_doc_retur(a.tenant_id, v_tin, p_period);
  SELECT * INTO rp FROM public.coretax_doc_pembatalan(a.tenant_id, v_tin, p_period);
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'invoice', q.invoice, 'number', q.number, 'issued_on', q.issued_on, 'vat', q.vat) ORDER BY q.issued_on DESC, q.id), '[]'::jsonb), coalesce(sum(q.vat), 0)
    INTO v_own, v_own_vat
    FROM (SELECT d.id, i.number AS invoice, d.number, d.issued_on, coalesce((SELECT sum(l.vat_amount) FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id), 0) AS vat
            FROM public.invoice_tax_documents d JOIN public.invoices i ON i.tenant_id = d.tenant_id AND i.id = d.invoice_id
           WHERE d.tenant_id = a.tenant_id AND d.removed_at IS NULL AND i.state = 'issued'
             AND to_char(public.tax_local_date(i.tenant_id, i.issued_at, i.branch_id), 'YYYY-MM') = p_period) q;
  -- a refund of such a bill is in no return file (coretax_doc_retur), and lowers the month of the bill all the same
  v_own_vat := v_own_vat - coalesce((SELECT sum(f.vat_reversed) FROM public.refunds f JOIN public.invoices i ON i.tenant_id = f.tenant_id AND i.id = f.invoice_id
    WHERE f.tenant_id = a.tenant_id AND f.state = 'paid' AND f.vat_reversed > 0 AND i.is_pkp_at_issue AND to_char(public.tax_local_date(f.tenant_id, f.paid_at, f.branch_id), 'YYYY-MM') = p_period
      AND EXISTS (SELECT 1 FROM public.invoice_tax_documents d WHERE d.tenant_id = i.tenant_id AND d.invoice_id = i.id AND d.removed_at IS NULL)), 0);
  SELECT coalesce(sum(m.amount), 0) INTO v_recorded FROM public.subledger_movements(a.tenant_id, ARRAY['vat']) m
   WHERE m.term NOT IN ('input_credited','paid') AND to_char(m.day, 'YYYY-MM') = p_period;
  RETURN jsonb_build_object(
    -- 0261 (rulebook 97): the month of the bill and the month of the payment side by side, until the adviser names one
    'own_documents', v_own, 'can_mark', a.role = 'finance',
    'months', CASE WHEN public.coretax_in_bounds(rt.n, rt.base, rt.vat) AND public.coretax_in_bounds(rr.n, rr.base, rr.vat)
                   THEN jsonb_build_object('billed', rt.vat + v_own_vat - rr.vat, 'recorded', v_recorded, 'difference', rt.vat + v_own_vat - rr.vat - v_recorded) END,
    'period', p_period, 'role', a.role, 'is_pkp', t.is_pkp, 'pkp_effective_from', t.pkp_effective_from, 'npwp_set', t.npwp IS NOT NULL,
    'gate_open', public.feature_gate_open('coretax_export'),
    'missing', coalesce((SELECT jsonb_agg(m.label ORDER BY m.obligation_key) FROM public.feature_gate_missing('coretax_export') m), '[]'::jsonb),
    'block', v_block,
    'docs', jsonb_build_object(
      'retail', CASE WHEN public.coretax_in_bounds(rt.n, rt.base, rt.vat)
                     THEN jsonb_build_object('n', rt.n, 'base', rt.base, 'vat', rt.vat, 'pending', rt.pending, 'mismatch', rt.mismatch, 'bounds_exceeded', false)
                     ELSE jsonb_build_object('n', 0, 'base', 0, 'vat', 0, 'pending', 0, 'mismatch', 0, 'bounds_exceeded', true) END,
      'faktur', jsonb_build_object('n', 0, 'base', 0, 'vat', 0, 'bounds_exceeded', false),
      'retur', CASE WHEN public.coretax_in_bounds(rr.n, rr.base, rr.vat) THEN jsonb_build_object('n', rr.n, 'base', rr.base, 'vat', rr.vat, 'bounds_exceeded', false)
                    ELSE jsonb_build_object('n', 0, 'base', 0, 'vat', 0, 'bounds_exceeded', true) END,
      'pembatalan', CASE WHEN public.coretax_in_bounds(rp.n, rp.base, rp.vat) THEN jsonb_build_object('n', rp.n, 'base', rp.base, 'vat', rp.vat, 'bounds_exceeded', false)
                         ELSE jsonb_build_object('n', 0, 'base', 0, 'vat', 0, 'bounds_exceeded', true) END),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('period', e.period, 'kind', e.doc_kind, 'sha256', e.sha256, 'rows', e.row_count, 'base', e.tax_base_total,
                                                           'vat', e.vat_total, 'by', s.display_name, 'at', e.exported_at) ORDER BY e.exported_at DESC, e.id DESC)
                           FROM (SELECT * FROM public.coretax_exports x WHERE x.tenant_id = a.tenant_id ORDER BY x.exported_at DESC, x.id DESC LIMIT 20) e
                           JOIN public.staff s ON s.tenant_id = e.tenant_id AND s.id = e.exported_by), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- bank_balance_record (from 0273): an account closed after a month can still get the balance of that month; before, that month stayed incomplete for good
CREATE OR REPLACE FUNCTION public.bank_balance_record(p_key text, p_account uuid, p_month text, p_balance bigint, p_note text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.subledger_actor(ARRAY['finance'], NULL);
  x public.bank_accounts;
  b public.bank_statement_balances;
  v_seq integer;
BEGIN
  SELECT * INTO x FROM public.bank_accounts y WHERE y.tenant_id = a.tenant_id AND y.id = p_account FOR UPDATE;
  IF x.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: account not found' USING ERRCODE = 'P0002';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_balance IS NULL OR p_balance NOT BETWEEN 0 AND 1000000000000000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: balance' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM public.bank_statement_balances y WHERE y.tenant_id = a.tenant_id AND y.command_key = p_key;
  IF b.id IS NOT NULL THEN
    IF (b.account_id, b.month, b.balance) IS DISTINCT FROM (x.id, p_month, p_balance) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a balance with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN b.id;
  END IF;
  -- a statement balance belongs to a month that is over
  IF coalesce(p_month, '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR p_month >= to_char(public.tax_local_date(a.tenant_id, clock_timestamp(), NULL), 'YYYY-MM') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: month' USING ERRCODE = '22023';
  END IF;
  IF public.tax_local_date(a.tenant_id, x.closed_at, NULL) < (to_date(p_month || '-01', 'YYYY-MM-DD') + interval '1 month')::date THEN -- closed in that month or before it
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: account_closed' USING ERRCODE = '55000';
  END IF;
  v_seq := coalesce((SELECT max(y.seq) FROM public.bank_statement_balances y WHERE y.tenant_id = a.tenant_id AND y.account_id = x.id AND y.month = p_month), 0) + 1;
  IF length(NULLIF(btrim(coalesce(p_note, '')), '')) NOT BETWEEN 3 AND 300 OR v_seq > 1 AND NULLIF(btrim(coalesce(p_note, '')), '') IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.bank_statement_balances (tenant_id, account_id, month, seq, balance, note, command_key, recorded_by)
  VALUES (a.tenant_id, x.id, p_month, v_seq, p_balance, NULLIF(btrim(coalesce(p_note, '')), ''), p_key, a.staff_id) RETURNING * INTO b;
  PERFORM public.audit_append('money_correction', 'bank_account', x.id, 'success', 'bank_balance_recorded');
  RETURN b.id;
END
$$;--> statement-breakpoint
-- bank_compare (from 0273): the change of a month left out what an account closed during it held at its start
CREATE OR REPLACE FUNCTION public.bank_compare(p_month text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.subledger_actor(ARRAY['owner','finance','auditor'], NULL);
  v_end date; v_before date; v_prev text; v_starts date := public.ledger_starts_on(a.tenant_id);
BEGIN
  IF coalesce(p_month, '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: month' USING ERRCODE = '22023';
  END IF;
  v_before := to_date(p_month || '-01', 'YYYY-MM-DD') - 1; v_prev := to_char(v_before, 'YYYY-MM');
  v_end := (to_date(p_month || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date;
  RETURN (WITH acc AS (
      SELECT x.id, x.name, x.last4, x.closed_at, b.balance, b.recorded_at, b.seq, b.note, st.display_name AS by, q.balance AS before
        FROM public.bank_accounts x
        LEFT JOIN LATERAL (SELECT y.* FROM public.bank_statement_balances y WHERE y.tenant_id = x.tenant_id AND y.account_id = x.id AND y.month = p_month ORDER BY y.seq DESC LIMIT 1) b ON true
        LEFT JOIN LATERAL (SELECT y.balance FROM public.bank_statement_balances y WHERE y.tenant_id = x.tenant_id AND y.account_id = x.id AND y.month = v_prev ORDER BY y.seq DESC LIMIT 1) q ON true
        LEFT JOIN public.staff st ON st.tenant_id = x.tenant_id AND st.id = b.recorded_by
       WHERE x.tenant_id = a.tenant_id AND (x.closed_at IS NULL OR public.tax_local_date(x.tenant_id, x.closed_at, NULL) > v_end OR b.id IS NOT NULL)),
    prev AS (SELECT CASE WHEN count(*) > 0 AND count(*) = count(q.balance) THEN sum(q.balance)::bigint END AS before -- the accounts of the month before, one closed since then included
               FROM public.bank_accounts x
               LEFT JOIN LATERAL (SELECT y.balance FROM public.bank_statement_balances y WHERE y.tenant_id = x.tenant_id AND y.account_id = x.id AND y.month = v_prev ORDER BY y.seq DESC LIMIT 1) q ON true
              WHERE x.tenant_id = a.tenant_id AND (x.closed_at IS NULL OR public.tax_local_date(x.tenant_id, x.closed_at, NULL) > v_before OR q.balance IS NOT NULL)),
    f AS (SELECT CASE WHEN count(*) > 0 AND count(*) = count(acc.balance) THEN sum(acc.balance)::bigint END AS typed,
                 (SELECT prev.before FROM prev) AS before,
                 CASE WHEN v_starts IS NULL OR v_starts <= v_end THEN public.ledger_account_at(a.tenant_id, 'bank', v_end) END AS book,
                 CASE WHEN v_starts IS NULL OR v_starts <= v_before THEN public.ledger_account_at(a.tenant_id, 'bank', v_before) END AS book_before FROM acc)
  SELECT jsonb_build_object('role', a.role, 'month', p_month, 'official', v_starts IS NOT NULL AND v_starts <= v_end, 'typed', f.typed, 'book', f.book, 'difference', f.typed - f.book,
    'typed_change', f.typed - f.before, 'book_change', f.book - f.book_before, 'transit', public.ledger_account_at(a.tenant_id, 'cash_transit', v_end), 'gateway', public.ledger_account_at(a.tenant_id, 'gateway_clearing', v_end),
    'waiting', public.ledger_waiting(a.tenant_id, v_end),
    'accounts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', acc.id, 'name', acc.name, 'last4', acc.last4, 'closed', acc.closed_at IS NOT NULL, 'balance', acc.balance, 'before', acc.before, 'recorded_at', acc.recorded_at,
        'by', acc.by, 'versions', coalesce(acc.seq, 0), 'note', CASE WHEN a.role <> 'auditor' THEN acc.note END) ORDER BY acc.name, acc.id) FROM acc), '[]'::jsonb)) FROM f);
END
$$;--> statement-breakpoint
-- ledger_opening_save (from 0261): the oldest start month is counted from the clinic's day, as the newest one is, not from the server's
CREATE OR REPLACE FUNCTION public.ledger_opening_save(p_key text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['finance']);
  v_start date;
  v_lines jsonb;
  v_digest text;
  v_id uuid;
  x jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ledger_period:' || a.tenant_id::text, 0));
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'starts_on' - 'source' - 'lines' <> '{}'::jsonb
     OR coalesce(p ->> 'starts_on', '') !~ '^[0-9]{4}-[0-9]{2}-01$' OR length(btrim(coalesce(p ->> 'source', ''))) NOT BETWEEN 10 AND 500
     OR jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'lines') > 60 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: opening' USING ERRCODE = '22023';
  END IF;
  SELECT y.id INTO v_id FROM public.ledger_opening_drafts y WHERE y.tenant_id = a.tenant_id AND y.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id; -- replay
  END IF;
  IF EXISTS (SELECT 1 FROM public.ledger_activations y WHERE y.tenant_id = a.tenant_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_active' USING ERRCODE = '55000';
  END IF;
  BEGIN
    v_start := (p ->> 'starts_on')::date;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start_date' USING ERRCODE = '22023';
  END;
  IF v_start > public.tax_local_date(a.tenant_id, clock_timestamp(), NULL) OR v_start < (date_trunc('month', public.tax_local_date(a.tenant_id, clock_timestamp(), NULL)::timestamp) - interval '11 months')::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start_date' USING ERRCODE = '22023';
  END IF;
  FOR x IN SELECT l FROM jsonb_array_elements(p -> 'lines') l LOOP
    IF jsonb_typeof(x) IS DISTINCT FROM 'object' OR x - 'account' - 'branch_id' - 'amount' <> '{}'::jsonb OR coalesce(x ->> 'amount', '') !~ '^-?[1-9][0-9]{0,12}$'
       OR public.ledger_opening_controlled(x ->> 'account') OR x ->> 'account' = 'opening_balance_equity'
       OR NOT EXISTS (SELECT 1 FROM public.ledger_accounts c WHERE c.tenant_id = a.tenant_id AND c.key = x ->> 'account' AND c.class IN ('asset','liability','equity'))
       OR x ->> 'branch_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id::text = x ->> 'branch_id') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: opening_line' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  v_lines := public.ledger_opening_lines(a.tenant_id, v_start, p -> 'lines');
  IF jsonb_array_length(v_lines) < 2 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: opening_empty' USING ERRCODE = '22023';
  END IF;
  v_digest := encode(sha256(convert_to(v_start::text || v_lines::text, 'UTF8')), 'hex');
  INSERT INTO public.ledger_opening_drafts (tenant_id, starts_on, lines, digest, source_note, command_key, prepared_by)
  VALUES (a.tenant_id, v_start, v_lines, v_digest, btrim(p ->> 'source'), p_key, a.staff_id) RETURNING id INTO v_id;
  -- the accountant's approval binds to these exact figures: a changed opening needs a new one
  INSERT INTO public.compliance_config_versions (tenant_id, kind, version) VALUES (a.tenant_id, 'ledger_opening', v_digest)
    ON CONFLICT (tenant_id, kind) DO UPDATE SET version = EXCLUDED.version, changed_at = now();
  PERFORM public.audit_append('money_correction', 'ledger_opening', v_id, 'success', 'ledger_opening_saved');
  RETURN v_id;
END
$$;
