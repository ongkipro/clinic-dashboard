-- 0332_dp_terms_v2: q-privacy
-- Decision 2 (DECIDED-q-privacy.md, UU 8/1999 Pasal 18(1)c and 18(3)): the DP terms without a forfeit are the standard, version 2. The clinic's owner switches
-- them on with a name and a date; no lawyer is asked. The variant with a forfeit stays off: it needs the name of the clinic's own legal adviser and the
-- warning read. Nothing recorded means nothing is forfeited. A DP taken before keeps the terms it was taken under (booking_deposits.forfeits).
-- Expand-only: one nullable column, one column that may be empty, one wider check, replaced bodies from 0277. REVIEW_REQUIRED (R3, money).
ALTER TABLE "deposit_legal_approvals" ALTER COLUMN "lawyer" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "deposit_legal_approvals" ADD COLUMN "responsible_name" text;--> statement-breakpoint
ALTER TABLE "deposit_legal_approvals" DROP CONSTRAINT "deposit_legal_approvals_check";--> statement-breakpoint
ALTER TABLE "deposit_legal_approvals" ADD CONSTRAINT "deposit_legal_approvals_check" CHECK ("deposit_legal_approvals"."kind" in ('approved','withdrawn') and ("deposit_legal_approvals"."lawyer" is null or length(btrim("deposit_legal_approvals"."lawyer")) between 3 and 120)
      and ("deposit_legal_approvals"."responsible_name" is null or length(btrim("deposit_legal_approvals"."responsible_name")) between 3 and 120)
      and case when "deposit_legal_approvals"."terms_version" < 2 then "deposit_legal_approvals"."lawyer" is not null
               else "deposit_legal_approvals"."responsible_name" is not null and ("deposit_legal_approvals"."kind" = 'withdrawn' or not "deposit_legal_approvals"."forfeits" or "deposit_legal_approvals"."lawyer" is not null) end
      and ("deposit_legal_approvals"."reference" is null or length(btrim("deposit_legal_approvals"."reference")) between 3 and 120) and "deposit_legal_approvals"."terms_version" >= 1
      and length("deposit_legal_approvals"."terms_text") between 20 and 4000 and "deposit_legal_approvals"."max_amount" between 1 and 1000000000000
      and "deposit_legal_approvals"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "deposit_legal_approvals"."recorded_as" = 'owner');--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.deposit_terms_version() RETURNS smallint LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT 2::smallint $$;--> statement-breakpoint
-- C2a; with p_forfeits C2a and C2b.
CREATE OR REPLACE FUNCTION public.deposit_terms_template(p_forfeits boolean) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 'Uang muka (DP) Rp{jumlah} adalah bagian dari harga layanan, bukan biaya tambahan. Saat Anda datang, DP dipakai untuk layanan yang dipesan. Bila tidak terpakai, DP masuk ke saldo Anda.' || E'\n\n'
      || CASE WHEN p_forfeits THEN 'Bila Anda mengubah atau membatalkan jadwal paling lambat {jam} jam sebelumnya, DP masuk ke saldo Anda. ' ELSE 'Bila Anda mengubah atau membatalkan jadwal, atau tidak datang, DP masuk ke saldo Anda. ' END
      || 'Saldo tidak kedaluwarsa dan dapat dipakai untuk layanan atau produk klinik. Anda juga dapat memintanya kembali sebagai uang.' || E'\n\n'
      || CASE WHEN p_forfeits THEN 'Bila Anda mengubah atau membatalkan jadwal kurang dari {jam} jam sebelumnya, atau tidak datang tanpa kabar, DP menjadi hak klinik.' || E'\n\n' ELSE '' END
      || 'Bila klinik membatalkan atau memindahkan jadwal, bila dokter menunda tindakan, atau bila Anda tidak jadi setelah penjelasan dokter, Anda memilih: tanggal lain, atau uang kembali.' || E'\n\n'
      || 'Uang dikembalikan paling lama 7 hari sejak Anda memintanya dan identitas Anda diperiksa. Mohon beri tahu kami paling lambat {jam} jam sebelumnya bila tidak bisa datang. Hubungi {kontak}.'
$$;--> statement-breakpoint
-- Nothing recorded, or an activation of an older text: a DP never becomes the clinic's.
CREATE OR REPLACE FUNCTION public.deposit_may_forfeit(p_tenant uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT coalesce((public.deposit_approval(p_tenant)).forfeits, false) $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.deposit_legal_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
  x public.deposit_legal_approvals;
  s jsonb;
BEGIN
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner' USING ERRCODE = '42501';
  END IF;
  x := public.deposit_approval(a.tenant_id);
  s := public.setting_value_at('SET-10', NULL, clock_timestamp());
  RETURN jsonb_build_object('version', public.deposit_terms_version(), 'practice', public.deposit_practice(), 'approved', x.id IS NOT NULL, 'forfeits', x.forfeits, 'max_amount', x.max_amount,
    'responsible', x.responsible_name, 'approved_on', x.approved_on,
    'switched_on', coalesce((s ->> 'dp_booking')::boolean, false), 'cutoff_hours', coalesce((s ->> 'batas_ubah')::integer, 24),
    'plain', public.deposit_terms_template(false), 'forfeit', public.deposit_terms_template(true),
    'highest_dp', (SELECT max(v.booking_dp_amount) FROM public.catalog_versions v WHERE v.tenant_id = a.tenant_id AND v.state = 'active' AND v.booking_dp_enabled),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'approved_on', l.approved_on, 'responsible', l.responsible_name, 'lawyer', l.lawyer, 'reference', l.reference,
                           'terms_version', l.terms_version, 'forfeits', l.forfeits, 'max_amount', l.max_amount, 'at', l.recorded_at, 'by', st.display_name) ORDER BY l.recorded_at DESC, l.id DESC)
                           FROM public.deposit_legal_approvals l JOIN public.staff st ON st.tenant_id = l.tenant_id AND st.id = l.recorded_by WHERE l.tenant_id = a.tenant_id), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- The owner switches a text on (or off again) with the name of the responsible person and the date. DP itself is switched on in SET-10.
CREATE OR REPLACE FUNCTION public.deposit_legal_record(p_key text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  cur public.deposit_legal_approvals;
  v_id uuid;
  v_on date;
  v_forfeits boolean;
BEGIN
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'kind' - 'approved_on' - 'responsible' - 'lawyer' - 'reference' - 'terms_version' - 'forfeits' - 'max_amount' - 'warned' <> '{}'::jsonb
     OR coalesce(p ->> 'kind', '') NOT IN ('approved','withdrawn') OR coalesce(p ->> 'approved_on', '') !~ '^\d{4}-\d{2}-\d{2}$'
     OR length(btrim(coalesce(p ->> 'responsible', ''))) NOT BETWEEN 3 AND 120 OR p ->> 'responsible' !~ '[[:alpha:]]'
     OR p ->> 'lawyer' IS NOT NULL AND length(btrim(p ->> 'lawyer')) NOT BETWEEN 3 AND 120 OR p ->> 'reference' IS NOT NULL AND length(btrim(p ->> 'reference')) NOT BETWEEN 3 AND 120 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: approval' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_on := (p ->> 'approved_on')::date;
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: approved_on' USING ERRCODE = '22023';
  END;
  IF v_on > (clock_timestamp() AT TIME ZONE 'Asia/Jayapura')::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: approved_on' USING ERRCODE = '22023';
  END IF;
  cur := public.deposit_approval(a.tenant_id);
  IF p ->> 'kind' = 'approved' THEN
    IF jsonb_typeof(p -> 'forfeits') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p -> 'max_amount') IS DISTINCT FROM 'number' OR (p ->> 'max_amount') !~ '^[1-9]\d{0,11}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: approval' USING ERRCODE = '22023';
    END IF;
    v_forfeits := (p ->> 'forfeits')::boolean;
    IF (p ->> 'terms_version') IS DISTINCT FROM public.deposit_terms_version()::text THEN -- the page showed an older text
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: terms_changed' USING ERRCODE = '55000';
    END IF;
    -- a text by which money is lost: the clinic's own legal adviser agreed in writing, and the warning was read
    IF v_forfeits AND (NULLIF(btrim(p ->> 'lawyer'), '') IS NULL OR (p -> 'warned') IS DISTINCT FROM 'true'::jsonb) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: forfeit_adviser' USING ERRCODE = '22023';
    END IF;
  ELSIF cur.id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_approved' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.deposit_legal_approvals (tenant_id, kind, approved_on, responsible_name, lawyer, reference, terms_version, terms_text, forfeits, max_amount, command_key, recorded_by, recorded_as)
  VALUES (a.tenant_id, p ->> 'kind', v_on, btrim(p ->> 'responsible'), NULLIF(btrim(p ->> 'lawyer'), ''), NULLIF(btrim(p ->> 'reference'), ''),
          CASE WHEN p ->> 'kind' = 'approved' THEN public.deposit_terms_version() ELSE cur.terms_version END,
          CASE WHEN p ->> 'kind' = 'approved' THEN public.deposit_terms_template(v_forfeits) ELSE cur.terms_text END,
          CASE WHEN p ->> 'kind' = 'approved' THEN v_forfeits ELSE cur.forfeits END, CASE WHEN p ->> 'kind' = 'approved' THEN (p ->> 'max_amount')::bigint ELSE cur.max_amount END,
          p_key, a.staff_id, a.role)
  RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'deposit_legal_approval', v_id, 'success', CASE WHEN p ->> 'kind' = 'approved' THEN 'deposit_terms_approved' ELSE 'deposit_terms_withdrawn' END);
  RETURN jsonb_build_object('id', v_id, 'kind', p ->> 'kind');
END
$$;
