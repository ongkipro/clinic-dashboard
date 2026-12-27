-- 0652: the WhatsApp bill carried the path /tagihan/<visit>, a page that does not exist. The message has four fields now: name, invoice numbers, amount, cashier of the
-- branch. outbound_params: 0317 body, the bill's fields. outbound_bill: 0109 body, only a template with four fields.
CREATE OR REPLACE FUNCTION public.outbound_params(o public.outbound_messages) RETURNS text[]
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_name text;
  v_branch text;
  v_tz text;
  v_out bigint;
  v_numbers text;
  v_at timestamptz;
  v_clinic text;
  v_token text;
  v_now timestamptz;
  v_fields integer;
BEGIN
  SELECT pt.full_name INTO v_name FROM public.patients pt WHERE pt.tenant_id = o.tenant_id AND pt.id = o.patient_id;
  SELECT b.name, b.timezone INTO v_branch, v_tz FROM public.branches b
   WHERE b.tenant_id = o.tenant_id AND b.id = coalesce(o.branch_id, (SELECT n.branch_id FROM public.wa_numbers n WHERE n.tenant_id = o.tenant_id AND n.id = o.wa_number_id));
  v_branch := coalesce(v_branch, (SELECT t.legal_name FROM public.tenants t WHERE t.id = o.tenant_id));
  v_tz := coalesce(v_tz, 'Asia/Jakarta');
  IF o.purpose = 'bill' THEN
    SELECT string_agg(coalesce(i.number, 'tagihan'), ', ' ORDER BY i.issued_at), sum(public.kasir_outstanding(i.tenant_id, i.id))::bigint
      INTO v_numbers, v_out
      FROM public.invoices i WHERE i.tenant_id = o.tenant_id AND i.visit_id = o.source_id AND i.state = 'issued' AND public.kasir_outstanding(i.tenant_id, i.id) > 0;
    -- amount, reference and the clinic's payment channel, never a treatment name (BILL-22); no link: no page shows a patient her unpaid bill yet (0652)
    RETURN ARRAY[v_name, coalesce(v_numbers, '-'), 'Rp' || replace(to_char(coalesce(v_out, 0), 'FM999G999G999G999'), ',', '.'),
                 'kasir ' || v_branch];
  ELSIF o.purpose = 'care_reminder' THEN
    -- T-095 (plan r1 P1-3, PRIV-15): an appointment reminder names the clinic, the branch, the date and the time — never the service
    SELECT ap.starts_at INTO v_at FROM public.appointments ap WHERE ap.tenant_id = o.tenant_id AND ap.id = o.source_id AND o.source_kind = 'appointment';
    IF v_at IS NULL THEN
      SELECT v.closed_at INTO v_at FROM public.visits v WHERE v.tenant_id = o.tenant_id AND v.id = o.source_id AND o.source_kind = 'followup' AND o.command_key LIKE 'auto:%';
      IF v_at IS NULL THEN
        RETURN ARRAY[v_name, v_branch];
      END IF;
      RETURN ARRAY[v_name, v_branch, extract(day FROM v_at AT TIME ZONE v_tz)::integer || ' '
        || (ARRAY['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'])[extract(month FROM v_at AT TIME ZONE v_tz)::integer]
        || ' ' || extract(year FROM v_at AT TIME ZONE v_tz)::integer];
    END IF;
    -- the clinic's display name (SET-1, read unbound: review r2 P3-2) else the legal name; dates without the server locale
    v_clinic := coalesce(nullif(btrim(public.followup_setting(o.tenant_id, 'SET-1', clock_timestamp()) ->> 'nama'), ''),
                         (SELECT t.legal_name FROM public.tenants t WHERE t.id = o.tenant_id));
    RETURN ARRAY[v_name, v_clinic || ' – ' || v_branch || ', '
      || (ARRAY['Minggu','Senin','Selasa','Rabu','Kamis','Jumat','Sabtu'])[extract(dow FROM v_at AT TIME ZONE v_tz)::integer + 1] || ' '
      || extract(day FROM v_at AT TIME ZONE v_tz)::integer || ' '
      || (ARRAY['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'])[extract(month FROM v_at AT TIME ZONE v_tz)::integer] || ' '
      || extract(year FROM v_at AT TIME ZONE v_tz)::integer || ' pukul ' || to_char(v_at AT TIME ZONE v_tz, 'HH24:MI')];
  ELSIF o.purpose = 'aftercare' THEN
    -- T-096 (plan r1 §3, P1-1): the link token is minted here, at claim time, and only its hash is kept (7 days from the claim); the plain
    -- token exists only in these params, sent to Meta. A new claim (a resend) mints a new token and the old one stops working. The
    -- claim time is read from the row (outbound_claim updates it without refreshing its loop record — review r2 P3-1).
    v_token := translate(encode(public.gen_random_bytes(32), 'base64'), '+/=', '-_');
    v_now := coalesce((SELECT x.claimed_at FROM public.outbound_messages x WHERE x.tenant_id = o.tenant_id AND x.id = o.id), clock_timestamp());
    UPDATE public.aftercare_notices SET token_hash = public.aftercare_hash(v_token), expires_at = v_now + interval '7 days', outbound_id = o.id,
           otp_hash = NULL, otp_expires_at = NULL, otp_attempts = 0, otp_locked_until = NULL, session_hash = NULL, session_expires_at = NULL
     WHERE tenant_id = o.tenant_id AND visit_id = o.source_id;
    v_clinic := coalesce(nullif(btrim(public.followup_setting(o.tenant_id, 'SET-1', clock_timestamp()) ->> 'nama'), ''),
                         (SELECT t.legal_name FROM public.tenants t WHERE t.id = o.tenant_id));
    -- "perawatan Anda": the patient's name, the clinic and branch, the path — never a treatment (PRIV-15)
    RETURN ARRAY[v_name, v_clinic || ' – ' || v_branch, '/aftercare/' || v_token];
  END IF;
  SELECT t.param_count INTO v_fields FROM public.wa_templates t WHERE t.tenant_id = o.tenant_id AND t.id = o.template_id;
  RETURN CASE WHEN v_fields >= 2 THEN ARRAY[v_name, v_branch] ELSE ARRAY[v_branch] END;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.outbound_bill(p_key text, p_visit uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
  v_tpl uuid;
  v_now timestamptz;
  v_id uuid;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.tenant_actor_lock() x;
  IF a.role NOT IN ('fo_cashier','manager','owner') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not send a bill' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('cashier') OR NOT public.tenant_capability('care_message') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot send a bill now' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: key' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF v.id IS NULL OR a.branch_id IS NOT NULL AND v.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  IF public.addition_unbilled_counted(v.tenant_id, v.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: unbilled_addition' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued'
                   AND public.kasir_outstanding(i.tenant_id, i.id) > 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: nothing_unpaid' USING ERRCODE = '55000';
  END IF;
  SELECT t.id INTO v_tpl FROM public.wa_templates t
   WHERE t.tenant_id = v.tenant_id AND t.name = 'tagihan_kunjungan' AND t.status = 'approved' AND t.category = 'utility' AND t.param_count = 4
   ORDER BY t.updated_at DESC, t.id LIMIT 1;
  IF v_tpl IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: bill_template_missing' USING ERRCODE = '55000';
  END IF;
  v_now := clock_timestamp();
  v_id := public.outbound_enqueue_do(v.tenant_id, p_key, 'bill', v.patient_id, v.branch_id, v_tpl, 'visit', v.id,
                                     (v_now AT TIME ZONE coalesce((SELECT b.timezone FROM public.branches b WHERE b.tenant_id = v.tenant_id AND b.id = v.branch_id), 'Asia/Jakarta'))::date,
                                     a.staff_id, a.role, v_now);
  PERFORM public.audit_append('settings_change', 'outbound_message', v_id, 'success', 'outbound_bill');
  RETURN v_id;
END
$$;
