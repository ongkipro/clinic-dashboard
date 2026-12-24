-- Cashier readers (fu-cashier; R3; PR-19, PR-21, PR-74, SET-32). Expand-only: four functions re-created with the same signature, so owner, grants and
-- attributes stay; no table, policy, amount or writer changes. Every key they returned before stays as it was.

-- 1. kasir_invoice_row (re-created from 0095): 'received', the money paid on the lines (kasir_line_paid: a simulated payment is not counted, an applied
-- booking deposit is). Total and outstanding alone read "Lunas" for a tagihan that became a receivable or was cancelled with nothing paid.
CREATE OR REPLACE FUNCTION public.kasir_invoice_row(i public.invoices, p_mask boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', i.id, 'number', i.number, 'state', i.state, 'counter', i.counter, 'consultation', i.consultation, 'visit_id', i.visit_id, 'issued_at', i.issued_at,
    'patient', public.kasir_patient_json(i.tenant_id, i.patient_id, p_mask),
    'total', (SELECT coalesce(sum(l.line_total), 0) FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id),
    'outstanding', public.kasir_outstanding(i.tenant_id, i.id),
    'received', (SELECT coalesce(sum(public.kasir_line_paid(l.tenant_id, l.id)), 0)::bigint FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id),
    'void_pending', EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = i.tenant_id AND ap.type = 'invoice_void' AND ap.subject_id = i.id AND ap.state = 'pending'))
$$;--> statement-breakpoint

-- 2. refund_line_options (re-created from 0095): what the line is, its quantity and the price of one unit before the discount, so that the refund form can
-- say what a waiting cash refund holds back: a product always, a treatment once refunds reach a whole unit (line_units_left, 0188), and nothing on
-- 'substitution', the price difference of a dearer package session (package_session_settled reads what was paid, not what was given back).
CREATE OR REPLACE FUNCTION public.refund_line_options(p_invoice uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  i public.invoices;
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF i.id IS NULL OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('invoice_id', i.id, 'number', i.number, 'state', i.state,
    'patient', public.kasir_patient_json(i.tenant_id, i.patient_id, a.role = 'auditor'),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'name', ci.name, 'line_total', l.line_total,
        'kind', (SELECT it.kind FROM public.catalog_items it WHERE it.tenant_id = l.tenant_id AND it.id = l.item_id), 'quantity', l.quantity, 'unit_price', l.unit_price,
        'substitution', l.substitution_id IS NOT NULL,
        'room', greatest(0, public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id)),
        'delivered', public.refund_line_delivered(l, i),
        'blocked', CASE WHEN i.state <> 'issued' THEN 'invoice_not_issued' WHEN i.patient_id IS NULL THEN 'invoice_without_patient'
                        WHEN i.consultation THEN 'consultation_line'
                        WHEN EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id) THEN 'package_line'
                        WHEN l.receivable_amount > 0 THEN 'line_on_receivable'
                        WHEN l.line_total - l.cancelled_amount - public.kasir_line_paid(l.tenant_id, l.id) > 0 THEN 'line_unpaid'
                        WHEN public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id) <= 0 THEN 'nothing_to_refund' END)
      ORDER BY l.created_at, l.id)
      FROM public.invoice_lines l JOIN public.catalog_versions ci ON ci.tenant_id = l.tenant_id AND ci.id = l.catalog_version_id
     WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- 3. template_placeholders (re-created from 0075): a clinic's own receipt may also hold what the standard receipt prints. kasir_receipt_body gives these
-- values to a template since 0148 (0161 is its newest body). The required fields stay as they were, so every stored template stays valid.
CREATE OR REPLACE FUNCTION public.template_placeholders(p_kind text, OUT required text[], OUT allowed text[])
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT r, r || o FROM (SELECT
    CASE p_kind
      WHEN 'letter' THEN ARRAY['klinik.nama','tanggal','pasien.nama','pasien.no_rm','dokter.nama','dokter.sip']
      WHEN 'receipt' THEN ARRAY['klinik.nama','cabang.alamat','klinik.npwp','struk.nomor','tanggal','struk.baris','struk.total']
      WHEN 'consent' THEN ARRAY['klinik.nama','pasien.nama','pasien.no_rm','tindakan.daftar','tindakan.risiko','tanggal','tanda_tangan']
      WHEN 'legal' THEN ARRAY['klinik.nama','vendor.nama','tanggal'] END AS r,
    CASE p_kind
      WHEN 'letter' THEN ARRAY['cabang.nama','cabang.alamat','pasien.tanggal_lahir','pasien.jenis_kelamin','kunjungan.tanggal',
                               'pemeriksaan.keluhan','pemeriksaan.objektif','pemeriksaan.asesmen','pemeriksaan.rencana','pemeriksaan.icd10']
      WHEN 'receipt' THEN ARRAY['cabang.nama','pasien.nama','pasien.no_rm','kasir.nama','struk.subtotal','struk.diskon','struk.total_tagihan','struk.ppn',
                                'struk.metode_bayar','vendor.nama']
      WHEN 'consent' THEN ARRAY['cabang.nama','dokter.nama','dokter.sip']
      WHEN 'legal' THEN ARRAY['klinik.npwp','cabang.alamat','vendor.nib','vendor.pse','vendor.npwp','vendor.situs','vendor.url_privasi',
                              'vendor.email_dukungan','vendor.telepon_dukungan'] END AS o) x
$$;--> statement-breakpoint

-- template_get (re-created from 0075): the preview has a sample for the new receipt fields.
CREATE OR REPLACE FUNCTION public.template_get(p_template uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.template_reader();
  t public.document_templates;
  ph record;
  vi jsonb := public.vendor_identity();
  sample jsonb;
  f text;
  k text;
BEGIN
  SELECT * INTO t FROM public.document_templates x WHERE x.tenant_id = a.tenant_id AND x.id = p_template;
  IF NOT FOUND OR NOT public.template_readable(t.tenant_id, t.kind) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: template not found' USING ERRCODE = 'P0002';
  END IF;
  ph := public.template_placeholders(t.kind);
  sample := jsonb_build_object(
    'klinik.nama', (SELECT x.legal_name FROM public.tenants x WHERE x.id = t.tenant_id),
    'klinik.npwp', (SELECT x.npwp FROM public.tenants x WHERE x.id = t.tenant_id),
    'tanggal', to_char((clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date, 'DD-MM-YYYY'),
    'cabang.nama', 'Cabang Contoh', 'cabang.alamat', 'Jl. Contoh No. 1',
    'pasien.nama', 'Pasien Contoh', 'pasien.no_rm', 'RM-CONTOH', 'pasien.tanggal_lahir', '01-01-1990', 'pasien.jenis_kelamin', 'Perempuan',
    'kunjungan.tanggal', to_char((clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date, 'DD-MM-YYYY'),
    'dokter.nama', 'dr. Contoh', 'dokter.sip', 'SIP-CONTOH',
    'pemeriksaan.keluhan', 'Keluhan contoh', 'pemeriksaan.objektif', 'Temuan contoh', 'pemeriksaan.asesmen', 'Asesmen contoh',
    'pemeriksaan.rencana', 'Rencana contoh', 'pemeriksaan.icd10', 'L70.0',
    'struk.nomor', 'INV-CONTOH', 'struk.baris', 'Layanan contoh × 1  Rp100.000', 'struk.total', 'Rp100.000', 'struk.metode_bayar', 'Tunai',
    'struk.subtotal', 'Rp100.000', 'struk.diskon', 'Rp0', 'struk.total_tagihan', 'Rp100.000', 'struk.ppn', 'Tanpa PPN', 'kasir.nama', 'Kasir Contoh',
    'tindakan.daftar', 'Tindakan contoh', 'tindakan.risiko', 'Risiko contoh', 'tanda_tangan', '(tanda tangan)');
  -- vendor_identity() keys (0017) under the template's names.
  FOR f, k IN SELECT * FROM (VALUES ('nama','legal_name'), ('nib','nib'), ('pse','pse_number'), ('npwp','npwp'), ('situs','website'),
                                     ('url_privasi','privacy_url'), ('email_dukungan','support_email'), ('telepon_dukungan','support_phone')) m(a, b) LOOP
    sample := sample || jsonb_build_object('vendor.' || f, coalesce(vi ->> k, '')
      || CASE WHEN vi -> 'placeholders' ? k THEN ' (contoh, belum diisi)' ELSE '' END);
  END LOOP;
  RETURN jsonb_build_object('id', t.id, 'kind', t.kind, 'letter_type', t.letter_type, 'name', t.name, 'state', t.state,
    'writable', a.role IN ('owner','admin_pusat') OR a.role = 'facility_head' AND t.kind IN ('consent','letter'),
    'required', to_jsonb(ph.required), 'allowed', to_jsonb(ph.allowed),
    'versions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'state', v.state, 'paper', v.paper, 'body', v.body,
                 'used', v.used_at IS NOT NULL, 'created_at', v.created_at,
                 'created_by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = v.tenant_id AND s.id = v.created_by),
                 'preview', public.template_fill(v.body, sample)) ORDER BY v.version DESC)
               FROM public.document_template_versions v WHERE v.tenant_id = t.tenant_id AND v.template_id = t.id), '[]'::jsonb));
END
$$;
