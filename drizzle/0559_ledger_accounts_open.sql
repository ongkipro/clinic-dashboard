-- AU-money-3: an account of the general ledger opens its entries (opening balance, lines, closing balance, the document behind each), the
-- journal list has pages, and finance turns a wrong manual journal back with one counter entry. Expand-only: ledger_journal stays for the old
-- page. The readers here do not take the clinic's writers' lock (dashboard_actor, HYG-AUDIT-108), and the booked date is written out in the
-- query: public.ledger_booked_date and ledger_official set a search path, so PostgreSQL cannot inline them (0.6 s for 100,000 entries).

-- One entry has one counter entry (journal_entries_guard says it too); the list reads the counter entry of each row through it.
CREATE UNIQUE INDEX "journal_entries_reverses_key" ON "journal_entries" USING btree ("tenant_id","reverses_entry_id") WHERE "journal_entries"."reverses_entry_id" is not null;--> statement-breakpoint

-- The document behind an entry: what it is, its number, and the record a reader of the books opens. Never a patient's name.
CREATE FUNCTION public.ledger_document(p_tenant uuid, p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k text;
  v uuid;
  n text;
BEGIN
  CASE p_kind
    WHEN 'payment_allocation' THEN
      SELECT 'receipt', r.id, r.number INTO k, v, n FROM public.payment_allocations x JOIN public.payments p ON p.tenant_id = x.tenant_id AND p.id = x.payment_id
        JOIN public.receipts r ON r.tenant_id = p.tenant_id AND r.id = p.receipt_id WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'balance_entry' THEN
      SELECT 'receipt', r.id, r.number INTO k, v, n FROM public.balance_entries x JOIN public.payments p ON p.tenant_id = x.tenant_id AND p.id = x.payment_id
        JOIN public.receipts r ON r.tenant_id = p.tenant_id AND r.id = p.receipt_id WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'payment_method_correction' THEN
      SELECT 'receipt', r.id, r.number INTO k, v, n FROM public.payment_method_corrections x JOIN public.receipts r ON r.tenant_id = x.tenant_id AND r.id = x.receipt_id
       WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'booking_deposit' THEN
      SELECT 'receipt', r.id, r.number INTO k, v, n FROM public.booking_deposits x JOIN public.receipts r ON r.tenant_id = x.tenant_id AND r.id = x.receipt_id
       WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'invoice' THEN
      SELECT 'invoice', i.id, i.number INTO k, v, n FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.id = p_id;
    WHEN 'invoice_line' THEN
      SELECT 'invoice', i.id, i.number INTO k, v, n FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
       WHERE l.tenant_id = p_tenant AND l.id = p_id;
    WHEN 'dispensing' THEN
      SELECT 'invoice', i.id, i.number INTO k, v, n FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
       WHERE l.tenant_id = p_tenant AND l.dispensing_id = p_id AND i.state = 'issued' ORDER BY i.issued_at DESC LIMIT 1;
      IF v IS NULL THEN
        SELECT 'invoice', i.id, i.number INTO k, v, n FROM public.dispensings d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = d.invoice_line_id
          JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id WHERE d.tenant_id = p_tenant AND d.id = p_id;
      END IF;
    WHEN 'treatment_execution' THEN -- the bill of its visit; a visit with more than one bill names none
      SELECT 'invoice', min(i.id::text)::uuid, min(i.number) INTO k, v, n FROM public.treatment_executions x JOIN public.invoices i ON i.tenant_id = x.tenant_id AND i.visit_id = x.visit_id AND i.state = 'issued'
       WHERE x.tenant_id = p_tenant AND x.id = p_id HAVING count(*) = 1;
    WHEN 'package' THEN
      SELECT 'invoice', i.id, i.number INTO k, v, n FROM public.packages x JOIN public.invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'package_session' THEN
      SELECT 'invoice', i.id, i.number INTO k, v, n FROM public.package_sessions s JOIN public.packages x ON x.tenant_id = s.tenant_id AND x.id = s.package_id
        JOIN public.invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id WHERE s.tenant_id = p_tenant AND s.id = p_id;
    WHEN 'refund' THEN
      SELECT 'refund', x.id INTO k, v FROM public.refunds x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'receivable' THEN
      SELECT 'receivable', x.id INTO k, v FROM public.receivables x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'write_off' THEN
      SELECT 'receivable', x.receivable_id INTO k, v FROM public.write_offs x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'expense' THEN
      SELECT 'expense', x.id INTO k, v FROM public.expenses x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'goods_receipt' THEN
      SELECT 'goods_receipt', x.id, x.delivery_note INTO k, v, n FROM public.goods_receipts x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'supplier_invoice' THEN
      SELECT 'supplier_invoice', x.id, x.number INTO k, v, n FROM public.supplier_invoices x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'supplier_payment_allocation' THEN
      SELECT 'supplier_invoice', i.id, i.number INTO k, v, n FROM public.supplier_payment_allocations x JOIN public.supplier_invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id
       WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'supplier_credit_application' THEN
      SELECT 'supplier_invoice', i.id, i.number INTO k, v, n FROM public.supplier_credit_applications x JOIN public.supplier_invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id
       WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'vat_input_credit' THEN
      SELECT 'supplier_invoice', i.id, i.number INTO k, v, n FROM public.vat_input_credits x JOIN public.supplier_invoices i ON i.tenant_id = x.tenant_id AND i.id = x.supplier_invoice_id
       WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'depot_transfer' THEN
      SELECT 'transfer', x.id INTO k, v FROM public.depot_transfers x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'stock_count' THEN
      SELECT 'stock_count', x.id INTO k, v FROM public.stock_counts x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'payout_batch' THEN
      SELECT 'payout_batch', x.id, x.period_key INTO k, v, n FROM public.payout_batches x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'cash_shift_count' THEN
      SELECT 'shift', x.shift_id INTO k, v FROM public.cash_shift_counts x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'cash_move' THEN
      SELECT 'shift', x.shift_id INTO k, v FROM public.cash_moves x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'gateway_settlement' THEN -- no page of its own: the number of the payout, to find it in Mutasi and at the provider
      SELECT 'settlement', NULL, x.reference_no INTO k, v, n FROM public.gateway_settlements x WHERE x.tenant_id = p_tenant AND x.id = p_id;
      RETURN CASE WHEN n IS NOT NULL THEN jsonb_build_object('kind', k, 'id', NULL, 'number', n) END;
    ELSE NULL;
  END CASE;
  RETURN CASE WHEN v IS NOT NULL THEN jsonb_build_object('kind', k, 'id', v, 'number', NULLIF(btrim(n), '')) END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_document(uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint

-- One entry as the screens show it. `reversible`: finance may still turn it back (ledger_manual_reverse checks the same again).
CREATE FUNCTION public.ledger_entry_json(e public.journal_entries, s public.ledger_activations) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', e.id, 'kind', e.kind, 'event', e.event, 'business_date', e.business_date, 'booked_on', public.ledger_booked_date(e.business_date, e.period, e.original_period),
    'period', e.period, 'original_period', e.original_period, 'map_version', e.map_version, 'memo', e.memo, 'posted_at', e.posted_at,
    'posted_by', (SELECT p.display_name FROM public.staff p WHERE p.tenant_id = e.tenant_id AND p.id = e.posted_by),
    'official', o.official, 'opening', e.source_kind = 'ledger_opening', 'reverses_entry_id', e.reverses_entry_id,
    'reversed_by', r.id, 'reversed_on', r.business_date, 'document', public.ledger_document(e.tenant_id, e.source_kind, e.source_id),
    'reversible', e.kind = 'manual' AND e.event IN ('ManualJournalPosted','LedgerOpeningCorrected') AND e.reverses_entry_id IS NULL AND r.id IS NULL AND (s.id IS NULL OR o.official)
                  AND NOT (e.source_kind = 'ledger_opening' AND EXISTS (SELECT 1 FROM public.ledger_periods p WHERE p.tenant_id = e.tenant_id AND p.period = e.period)),
    'lines', (SELECT jsonb_agg(jsonb_build_object('account', c.key, 'label', c.label, 'branch_id', l.branch_id, 'debit', l.debit, 'credit', l.credit) ORDER BY l.id)
                FROM public.journal_lines l JOIN public.ledger_accounts c ON c.tenant_id = l.tenant_id AND c.id = l.account_id WHERE l.tenant_id = e.tenant_id AND l.entry_id = e.id))
    FROM (SELECT CASE WHEN s.starts_on IS NOT NULL THEN public.ledger_official(e, s.starts_on, s.activated_at) ELSE s.id IS NOT NULL END AS official) o
    LEFT JOIN public.journal_entries r ON r.tenant_id = e.tenant_id AND r.reverses_entry_id = e.id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_entry_json(public.journal_entries, public.ledger_activations) FROM PUBLIC;--> statement-breakpoint

-- The entries of one account in a period, oldest first with the balance after each line. The same months, branch and official rule as
-- ledger_report, so opening, debit, credit and closing are its row of the trial balance.
CREATE FUNCTION public.ledger_account_rows(p_account text, p_from date, p_to date, p_branch uuid, p_page integer, p_size integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  c public.ledger_accounts;
  s public.ledger_activations;
  v_from date := p_from;
  v_official boolean;
BEGIN
  SELECT * INTO a FROM public.dashboard_actor(ARRAY['owner','finance','auditor'], p_branch);
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 OR p_page IS NULL OR p_page < 1 OR p_size IS NULL OR p_size NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO c FROM public.ledger_accounts x WHERE x.tenant_id = a.tenant_id AND x.key = p_account;
  IF c.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: account' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO s FROM public.ledger_activations x WHERE x.tenant_id = a.tenant_id;
  v_official := coalesce(p_to >= s.starts_on, false);
  IF v_official THEN v_from := greatest(p_from, s.starts_on); END IF;
  RETURN (
    WITH bk AS (
      SELECT l.id, l.entry_id, l.branch_id, l.debit, l.credit, e.posted_at, e.original_period, e.source_kind,
             CASE WHEN e.period = e.original_period THEN e.business_date ELSE to_date(e.period || '-01', 'YYYY-MM-DD') END AS booked
        FROM public.journal_lines l JOIN public.journal_entries e ON e.tenant_id = l.tenant_id AND e.id = l.entry_id
       WHERE l.tenant_id = a.tenant_id AND l.account_id = c.id AND e.tenant_id = a.tenant_id AND e.period <= to_char(p_to, 'YYYY-MM') AND (p_branch IS NULL OR l.branch_id = p_branch)),
    ln AS MATERIALIZED (
      SELECT b.*, CASE WHEN b.source_kind = 'ledger_opening' THEN s.starts_on - 1 ELSE b.booked END AS d FROM bk b
       WHERE b.booked <= p_to AND (NOT v_official OR b.booked >= s.starts_on AND NOT (b.original_period < to_char(s.starts_on, 'YYYY-MM') AND b.posted_at <= s.activated_at))),
    t AS (
      SELECT coalesce(sum(debit - credit) FILTER (WHERE d < v_from), 0)::bigint opening, coalesce(sum(debit) FILTER (WHERE d >= v_from), 0)::bigint debit,
             coalesce(sum(credit) FILTER (WHERE d >= v_from), 0)::bigint credit, coalesce(sum(debit - credit), 0)::bigint closing, count(*) FILTER (WHERE d >= v_from) AS total FROM ln),
    pg AS (SELECT least(p_page::bigint, greatest(1, (t.total + p_size - 1) / p_size)) AS n, greatest(1, (t.total + p_size - 1) / p_size) AS count FROM t),
    numbered AS (
      SELECT ln.*, row_number() OVER w AS rn, sum(debit - credit) OVER w AS moved FROM ln WHERE d >= v_from WINDOW w AS (ORDER BY d, posted_at, entry_id, id ROWS UNBOUNDED PRECEDING)),
    page AS (SELECT x.* FROM numbered x, pg WHERE x.rn > (pg.n - 1) * p_size AND x.rn <= pg.n * p_size)
    SELECT jsonb_build_object('status', public.ledger_status_json(a.tenant_id), 'official', v_official OR s.id IS NOT NULL AND s.starts_on IS NULL, 'from', v_from, 'to', p_to, 'branch_id', p_branch,
      'account', jsonb_build_object('key', c.key, 'label', c.label, 'class', c.class), 'opening', t.opening, 'debit', t.debit, 'credit', t.credit, 'closing', t.closing,
      'total', t.total, 'page', pg.n, 'pages', pg.count,
      'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'entry_id', x.entry_id, 'day', x.d, 'business_date', e.business_date, 'kind', e.kind, 'event', e.event, 'memo', e.memo,
                                                            'branch_id', x.branch_id, 'debit', x.debit, 'credit', x.credit, 'balance', t.opening + x.moved, 'reverses_entry_id', e.reverses_entry_id,
                                                            'document', public.ledger_document(a.tenant_id, e.source_kind, e.source_id)) ORDER BY x.rn)
                          FROM page x JOIN public.journal_entries e ON e.tenant_id = a.tenant_id AND e.id = x.entry_id), '[]'::jsonb),
      'accounts', (SELECT jsonb_agg(jsonb_build_object('key', q.key, 'label', q.label, 'class', q.class) ORDER BY q.class, q.key) FROM public.ledger_accounts q WHERE q.tenant_id = a.tenant_id))
      FROM t, pg);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_account_rows(text, date, date, uuid, integer, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ledger_account_rows(text, date, date, uuid, integer, integer) TO clinic_app;--> statement-breakpoint

-- The journal in pages, newest first (ledger_journal stops at the newest 200). p_manual: only what a person wrote.
CREATE FUNCTION public.ledger_entries(p_from date, p_to date, p_branch uuid, p_manual boolean, p_page integer, p_size integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  s public.ledger_activations;
  v_total bigint;
  v_page bigint;
  v_ids uuid[];
BEGIN
  SELECT * INTO a FROM public.dashboard_actor(ARRAY['owner','finance','auditor'], p_branch);
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 OR p_page IS NULL OR p_page < 1 OR p_size IS NULL OR p_size NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO s FROM public.ledger_activations x WHERE x.tenant_id = a.tenant_id;
  WITH hit AS MATERIALIZED (
    SELECT x.id, x.posted_at FROM public.journal_entries x
     WHERE x.tenant_id = a.tenant_id AND x.period BETWEEN to_char(p_from, 'YYYY-MM') AND to_char(p_to, 'YYYY-MM')
       AND CASE WHEN x.period = x.original_period THEN x.business_date ELSE to_date(x.period || '-01', 'YYYY-MM-DD') END BETWEEN p_from AND p_to
       AND (NOT coalesce(p_manual, false) OR x.kind = 'manual')
       AND (p_branch IS NULL OR EXISTS (SELECT 1 FROM public.journal_lines l WHERE l.tenant_id = x.tenant_id AND l.entry_id = x.id AND l.branch_id = p_branch))),
  n AS (SELECT count(*) AS total, least(p_page::bigint, greatest(1, (count(*) + p_size - 1) / p_size)) AS page FROM hit)
  SELECT n.total, n.page, ARRAY(SELECT h.id FROM hit h ORDER BY h.posted_at DESC, h.id DESC LIMIT p_size OFFSET (n.page - 1) * p_size) INTO v_total, v_page, v_ids FROM n;
  RETURN jsonb_build_object('status', public.ledger_status_json(a.tenant_id), 'total', v_total, 'page', v_page, 'pages', greatest(1, (v_total + p_size - 1) / p_size),
    'entries', coalesce((SELECT jsonb_agg(public.ledger_entry_json(e, s) ORDER BY e.posted_at DESC, e.id DESC) FROM public.journal_entries e WHERE e.tenant_id = a.tenant_id AND e.id = ANY (v_ids)), '[]'::jsonb),
    'accounts', (SELECT jsonb_agg(jsonb_build_object('key', c.key, 'label', c.label, 'class', c.class) ORDER BY c.class, c.key) FROM public.ledger_accounts c WHERE c.tenant_id = a.tenant_id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_entries(date, date, uuid, boolean, integer, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ledger_entries(date, date, uuid, boolean, integer, integer) TO clinic_app;--> statement-breakpoint

-- One entry, for its own page.
CREATE FUNCTION public.ledger_entry(p_entry uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  e public.journal_entries;
  s public.ledger_activations;
BEGIN
  SELECT * INTO a FROM public.dashboard_actor(ARRAY['owner','finance','auditor'], NULL);
  SELECT * INTO e FROM public.journal_entries x WHERE x.tenant_id = a.tenant_id AND x.id = p_entry;
  IF e.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: entry' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO s FROM public.ledger_activations x WHERE x.tenant_id = a.tenant_id;
  RETURN jsonb_build_object('status', public.ledger_status_json(a.tenant_id), 'entry', public.ledger_entry_json(e, s));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_entry(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ledger_entry(uuid) TO clinic_app;--> statement-breakpoint

-- Balik Jurnal: the counter entry of a manual journal, the same lines with debit and credit changed. Both stay. Finance alone, once per
-- journal, on a day from the journal's own day to today in an open month; a counter entry is not turned back itself. A correction of the
-- opening entry is turned back on the first official day, where it stands. What a person did not write is countered by its own document.
CREATE FUNCTION public.ledger_manual_reverse(p_key text, p_entry uuid, p_date date, p_memo text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['finance']);
  s public.ledger_activations;
  e public.journal_entries;
  r public.journal_entries;
  v_id uuid;
BEGIN
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_date IS NULL OR length(btrim(coalesce(p_memo, ''))) NOT BETWEEN 10 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reversal' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM public.journal_entries x WHERE x.tenant_id = a.tenant_id AND x.posting_key = 'manual_reversal:' || p_key;
  IF r.id IS NOT NULL THEN
    IF (r.reverses_entry_id, r.business_date, r.memo) IS DISTINCT FROM (p_entry, p_date, btrim(p_memo)) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a counter entry with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN r.id; -- replay
  END IF;
  SELECT * INTO e FROM public.journal_entries x WHERE x.tenant_id = a.tenant_id AND x.id = p_entry;
  IF e.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: entry' USING ERRCODE = 'P0002';
  END IF;
  IF e.kind <> 'manual' OR e.event NOT IN ('ManualJournalPosted','LedgerOpeningCorrected') OR e.reverses_entry_id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: not_manual' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.journal_entries x WHERE x.tenant_id = a.tenant_id AND x.reverses_entry_id = e.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_reversed' USING ERRCODE = '55000';
  END IF;
  -- a preview entry is not in the official books, so a counter entry in an official month would leave a difference there
  SELECT * INTO s FROM public.ledger_activations x WHERE x.tenant_id = a.tenant_id;
  IF s.starts_on IS NOT NULL AND NOT public.ledger_official(e, s.starts_on, s.activated_at) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: before_start' USING ERRCODE = '55000';
  END IF;
  IF e.source_kind = 'ledger_opening' THEN
    IF p_date IS DISTINCT FROM s.starts_on THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: opening_date' USING ERRCODE = '22023';
    END IF;
  ELSIF p_date < e.business_date OR p_date > greatest(e.business_date, public.tax_local_date(a.tenant_id, clock_timestamp(), NULL)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reversal_date' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ledger_periods x WHERE x.tenant_id = a.tenant_id AND x.period = to_char(p_date, 'YYYY-MM')) THEN
    RAISE EXCEPTION 'ERR_PERIOD_LOCKED: %', to_char(p_date, 'YYYY-MM') USING ERRCODE = '55000';
  END IF;
  -- kind manual: a person wrote it, so the entry keeps who (journal_entries_check)
  v_id := public.ledger_post(a.tenant_id, 'manual', 'manual_reversal:' || p_key, 'ManualJournalReversed', e.source_kind, e.id, NULL, p_date,
    (SELECT jsonb_agg(public.jl(c.key, l.branch_id, l.credit, l.debit) ORDER BY l.id) FROM public.journal_lines l JOIN public.ledger_accounts c ON c.tenant_id = l.tenant_id AND c.id = l.account_id
      WHERE l.tenant_id = a.tenant_id AND l.entry_id = e.id), btrim(p_memo), a.staff_id, e.id);
  PERFORM public.audit_append('money_correction', 'journal_entry', v_id, 'success', 'manual_journal_reversed');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_manual_reverse(text, uuid, date, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ledger_manual_reverse(text, uuid, date, text) TO clinic_app;--> statement-breakpoint

-- ledger_report (from 0261_ledger_start.sql): the same figures without the writers' lock and without a function call per line
CREATE OR REPLACE FUNCTION public.ledger_report(p_from date, p_to date, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  s public.ledger_activations;
  v_from date := p_from;
  v_official boolean;
BEGIN
  SELECT * INTO a FROM public.dashboard_actor(ARRAY['owner','finance','auditor'], p_branch); -- off the writers' lock
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  -- 0261 (rulebook 77): a period that reaches the official months shows them alone, from the opening entry on; an earlier one stays a preview
  SELECT * INTO s FROM public.ledger_activations x WHERE x.tenant_id = a.tenant_id;
  v_official := coalesce(p_to >= s.starts_on, false);
  IF v_official THEN v_from := greatest(p_from, s.starts_on); END IF;
  RETURN (
    WITH bk AS (
      SELECT l.entry_id, l.account_id, l.debit, l.credit, e.posted_at, e.original_period, e.source_kind,
             CASE WHEN e.period = e.original_period THEN e.business_date ELSE to_date(e.period || '-01', 'YYYY-MM-DD') END AS booked
        FROM public.journal_lines l JOIN public.journal_entries e ON e.tenant_id = l.tenant_id AND e.id = l.entry_id
       WHERE l.tenant_id = a.tenant_id AND e.tenant_id = a.tenant_id AND e.period <= to_char(p_to, 'YYYY-MM') AND (p_branch IS NULL OR l.branch_id = p_branch)),
    ln AS MATERIALIZED (
      SELECT b.entry_id, b.account_id, b.debit, b.credit, CASE WHEN b.source_kind = 'ledger_opening' THEN s.starts_on - 1 ELSE b.booked END AS d FROM bk b
       WHERE b.booked <= p_to AND (NOT v_official OR b.booked >= s.starts_on AND NOT (b.original_period < to_char(s.starts_on, 'YYYY-MM') AND b.posted_at <= s.activated_at))),
    sums AS (
      SELECT account_id,
             sum(CASE WHEN d < v_from THEN debit - credit ELSE 0 END)::bigint opening,
             sum(CASE WHEN d >= v_from THEN debit ELSE 0 END)::bigint debit,
             sum(CASE WHEN d >= v_from THEN credit ELSE 0 END)::bigint credit,
             sum(debit - credit)::bigint closing
        FROM ln GROUP BY account_id),
    tb AS (SELECT c.key, c.label, c.class, z.opening, z.debit, z.credit, z.closing FROM sums z JOIN public.ledger_accounts c ON c.tenant_id = a.tenant_id AND c.id = z.account_id),
    -- Cash flow by counter class (r9, review 94a7a512 #1): value-preserving, per entry. The entry's net cash movement (cash, petty cash, bank,
    -- clearing lines in scope) is attributed to the classes of its non-cash lines on the opposite side (credit side for an inflow, debit side
    -- for an outflow): one class gets all; mixed classes share it exactly by their opposite-side amounts, integer, largest remainder (ties by
    -- class name). So the class amounts sum to the net cash movement. A cash-to-cash transfer (no non-cash line) attributes nothing.
    cash_e AS (
      SELECT x.entry_id, sum(x.debit - x.credit)::bigint net FROM ln x JOIN public.ledger_accounts c ON c.tenant_id = a.tenant_id AND c.id = x.account_id
       WHERE x.d >= v_from AND c.key IN ('cash_shift','petty_cash','bank','gateway_clearing') GROUP BY x.entry_id HAVING sum(x.debit - x.credit) <> 0),
    cnt AS (
      SELECT ce.entry_id, ce.net, c2.class, sum(CASE WHEN ce.net > 0 THEN l2.credit ELSE l2.debit END)::bigint w
        FROM cash_e ce JOIN public.journal_lines l2 ON l2.tenant_id = a.tenant_id AND l2.entry_id = ce.entry_id
        JOIN public.ledger_accounts c2 ON c2.tenant_id = l2.tenant_id AND c2.id = l2.account_id
       WHERE c2.key NOT IN ('cash_shift','petty_cash','bank','gateway_clearing')
       GROUP BY ce.entry_id, ce.net, c2.class HAVING sum(CASE WHEN ce.net > 0 THEN l2.credit ELSE l2.debit END) > 0),
    -- Exact integer arithmetic (r10, review dbe45699): a line may be up to Rp1,000,000,000,000, so |net| × weight can exceed bigint — the
    -- product is numeric and split with integer div / mod (no floating point, no fractional division); only the bounded results (a share
    -- ≤ |net|, a remainder < the total weight) are cast back to bigint.
    shares AS (
      SELECT entry_id, net, class, w, sum(w::numeric) OVER (PARTITION BY entry_id) tw FROM cnt),
    parts AS (
      SELECT entry_id, net, class, div(abs(net)::numeric * w::numeric, tw)::bigint base, mod(abs(net)::numeric * w::numeric, tw) rem FROM shares),
    ranked AS (
      SELECT p.*, row_number() OVER (PARTITION BY entry_id ORDER BY rem DESC, class) rk,
             abs(net) - (sum(base::numeric) OVER (PARTITION BY entry_id))::bigint left_over
        FROM parts p),
    cash AS (
      SELECT class, sum(sign(net) * (base + CASE WHEN rk <= left_over THEN 1 ELSE 0 END))::bigint amount FROM ranked GROUP BY class)
    SELECT jsonb_build_object(
      'status', public.ledger_status_json(a.tenant_id), 'from', v_from, 'official', v_official OR s.id IS NOT NULL AND s.starts_on IS NULL, 'to', p_to, 'branch_id', p_branch,
      'trial_balance', coalesce((SELECT jsonb_agg(jsonb_build_object('key', key, 'label', label, 'class', class, 'opening', opening, 'debit', debit, 'credit', credit,
                                                                     'closing', closing) ORDER BY class, key) FROM tb), '[]'::jsonb),
      'income', coalesce((SELECT jsonb_agg(jsonb_build_object('key', key, 'label', label, 'class', class, 'amount', CASE WHEN class = 'revenue' THEN credit - debit ELSE debit - credit END)
                                           ORDER BY class DESC, key) FROM tb WHERE class IN ('revenue','expense') AND (debit <> 0 OR credit <> 0)), '[]'::jsonb),
      'net_income', coalesce((SELECT sum(CASE WHEN class = 'revenue' THEN credit - debit ELSE debit - credit END * CASE WHEN class = 'revenue' THEN 1 ELSE -1 END)
                                FROM tb WHERE class IN ('revenue','expense')), 0),
      'balance_sheet', coalesce((SELECT jsonb_agg(jsonb_build_object('key', key, 'label', label, 'class', class,
                                                                     'amount', CASE WHEN class = 'asset' THEN closing ELSE -closing END) ORDER BY class, key)
                                   FROM tb WHERE class IN ('asset','liability','equity') AND closing <> 0), '[]'::jsonb),
      'retained', coalesce((SELECT -sum(closing) FROM tb WHERE class IN ('revenue','expense')), 0),
      'cash_flow', coalesce((SELECT jsonb_object_agg(class, amount) FROM cash), '{}'::jsonb),
      'balanced', coalesce((SELECT sum(closing) = 0 FROM tb), true)));
END
$$;
