-- 0326_clinic_proposals: q-tax
-- T13 (DECIDED-q-tax.md): the finance gates open on the app's own researched proposal, read and signed by a named person of the clinic, next to an
-- uploaded file. Nothing opens by itself and nothing says that an accountant, tax adviser or authority approved it.
-- - compliance_proposals: the text per obligation and version (platform registry; any obligation may get rows, also from other lanes).
-- - evidence_adopt: writes the exact text that was read, with name, position, date and the responsibility sentence, as the newest evidence of the
--   obligation. evidence_decide then approves it as any other file: another person where one exists.
-- - a proposal has no expiry by itself (a cashier must not stop on a date nobody chose); it is looked at again every January and when a newer version
--   exists. An uploaded file keeps its validity.
-- Expand only: one table, two nullable columns, one wider check, one new function, one replaced body, plain labels. REVIEW_REQUIRED (R3, gates of money).
CREATE TABLE "compliance_proposals" (
	"obligation_key" text NOT NULL,
	"version" integer NOT NULL,
	"title" text NOT NULL,
	"researched_on" date NOT NULL,
	"body" jsonb NOT NULL,
	CONSTRAINT "compliance_proposals_key" UNIQUE("obligation_key","version"),
	CONSTRAINT "compliance_proposals_check" CHECK ("compliance_proposals"."version" between 1 and 999 and length(btrim("compliance_proposals"."title")) between 3 and 160 and jsonb_typeof("compliance_proposals"."body") = 'object'
      and jsonb_typeof("compliance_proposals"."body" -> 'rule') = 'array' and jsonb_typeof("compliance_proposals"."body" -> 'sources') = 'array' and jsonb_typeof("compliance_proposals"."body" -> 'effect') = 'array'
      and jsonb_typeof("compliance_proposals"."body" -> 'duties') = 'array' and jsonb_typeof("compliance_proposals"."body" -> 'confidence') = 'string' and jsonb_typeof("compliance_proposals"."body" -> 'change') = 'string')
);--> statement-breakpoint
ALTER TABLE "compliance_proposals" ADD CONSTRAINT "compliance_proposals_obligation_key_compliance_obligations_key_fk" FOREIGN KEY ("obligation_key") REFERENCES "public"."compliance_obligations"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence_files" ADD COLUMN "proposal_version" integer;--> statement-breakpoint
ALTER TABLE "evidence_files" ADD COLUMN "signer_position" text;--> statement-breakpoint
ALTER TABLE "evidence_files" DROP CONSTRAINT "evidence_files_media_check";--> statement-breakpoint
ALTER TABLE "evidence_files" ADD CONSTRAINT "evidence_files_media_check" CHECK ("evidence_files"."media_type" in ('application/pdf','image/png','image/jpeg') and num_nonnulls("evidence_files"."proposal_version", "evidence_files"."signer_position") = 0
      or "evidence_files"."media_type" = 'text/plain' and "evidence_files"."proposal_version" is not null and length(btrim("evidence_files"."signer_position")) between 2 and 120);--> statement-breakpoint
ALTER TABLE public.compliance_proposals ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY compliance_proposals_read ON public.compliance_proposals FOR SELECT TO clinic_app USING (public.compliance_may_read(obligation_key));--> statement-breakpoint
GRANT SELECT ON public.compliance_proposals TO clinic_app;--> statement-breakpoint
GRANT SELECT (proposal_version, signer_position) ON public.evidence_files TO clinic_app;--> statement-breakpoint
CREATE TRIGGER compliance_proposals_immutable BEFORE UPDATE OR DELETE ON public.compliance_proposals FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.compliance_proposals ENABLE ALWAYS TRIGGER compliance_proposals_immutable;--> statement-breakpoint
CREATE TRIGGER compliance_proposals_no_truncate BEFORE TRUNCATE ON public.compliance_proposals FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.compliance_proposals ENABLE ALWAYS TRIGGER compliance_proposals_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.compliance_proposals', 'platform', 'compliance', '{owner,admin_pusat,auditor,facility_head,finance}', 'migrations (the researched text of one obligation and version)', 'none');--> statement-breakpoint
-- The text as it is read and signed; the page draws the same parts from `body`.
CREATE FUNCTION public.compliance_proposal_text(p public.compliance_proposals) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT concat_ws(E'\n', 'USULAN APLIKASI', p.title, 'Versi ' || p.version || ', disusun ' || to_char(p.researched_on, 'DD-MM-YYYY'),
    'Usulan ini hasil riset penyusun aplikasi. Belum diperiksa akuntan, konsultan pajak, atau instansi.',
    '', 'ATURAN YANG DIPAKAI', (SELECT string_agg('- ' || x, E'\n' ORDER BY n) FROM jsonb_array_elements_text(p.body -> 'rule') WITH ORDINALITY t(x, n)),
    '', 'YANG BERUBAH DI APLIKASI', (SELECT string_agg('- ' || x, E'\n' ORDER BY n) FROM jsonb_array_elements_text(p.body -> 'effect') WITH ORDINALITY t(x, n)),
    '', 'YANG TETAP TUGAS KLINIK', (SELECT string_agg('- ' || x, E'\n' ORDER BY n) FROM jsonb_array_elements_text(p.body -> 'duties') WITH ORDINALITY t(x, n)),
    '', 'SUMBER', (SELECT string_agg('- ' || x, E'\n' ORDER BY n) FROM jsonb_array_elements_text(p.body -> 'sources') WITH ORDINALITY t(x, n)),
    '', 'TINGKAT KEYAKINAN', p.body ->> 'confidence', '', 'CARA MENGUBAH NANTI', p.body ->> 'change')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.compliance_proposal_text(public.compliance_proposals) FROM PUBLIC;--> statement-breakpoint
-- The proposal read and signed. p_version: the version on the screen; a newer one since then is a conflict. The same person, position and version again
-- (a double press) is the same signature.
CREATE FUNCTION public.evidence_adopt(p_obligation text, p_version integer, p_name text, p_position text, p_accept boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  o public.compliance_obligations;
  p public.compliance_proposals;
  i public.evidence_items;
  f record;
  v_name text;
  v_signer text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_position text := regexp_replace(btrim(coalesce(p_position, '')), '\s+', ' ', 'g');
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_content bytea;
  v_file uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  SELECT * INTO o FROM public.compliance_obligations WHERE key = p_obligation;
  SELECT * INTO p FROM public.compliance_proposals x WHERE x.obligation_key = p_obligation ORDER BY x.version DESC LIMIT 1;
  IF o.key IS NULL OR o.scope <> 'tenant' OR p.obligation_key IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: no proposal for this obligation' USING ERRCODE = 'P0002';
  END IF;
  IF NOT coalesce(public.compliance_may_act(a.role, o.area), false) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: this role does not handle this evidence' USING ERRCODE = '42501';
  END IF;
  IF p_accept IS NOT TRUE OR length(v_signer) NOT BETWEEN 2 AND 120 OR length(v_position) NOT BETWEEN 2 AND 120 OR v_signer !~ '[[:alpha:]]' OR v_position !~ '[[:alpha:]]' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: name, position and the responsibility sentence are needed' USING ERRCODE = '22023';
  END IF;
  IF p_version IS DISTINCT FROM p.version THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a newer proposal exists' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.evidence_items (tenant_id, obligation_key) VALUES (a.tenant_id, o.key)
  ON CONFLICT ON CONSTRAINT evidence_items_one_per_obligation DO NOTHING;
  SELECT * INTO STRICT i FROM public.evidence_items x WHERE x.tenant_id = a.tenant_id AND x.obligation_key = o.key FOR UPDATE;
  SELECT x.id, x.proposal_version, x.expert_name, x.signer_position, x.uploaded_by, x.version INTO f FROM public.evidence_files x WHERE x.item_id = i.id ORDER BY x.version DESC LIMIT 1;
  IF f.id IS NOT NULL AND f.proposal_version = p.version AND public.evidence_item_status(i.id) IN ('submitted','approved') THEN
    IF i.state = 'submitted' AND (f.expert_name, f.signer_position, f.uploaded_by) IS NOT DISTINCT FROM (v_signer, v_position, a.staff_id) THEN
      RETURN f.id;
    END IF;
    IF public.evidence_item_status(i.id) = 'approved' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: this version is already in force' USING ERRCODE = '55000';
    END IF;
  END IF;
  SELECT display_name INTO STRICT v_name FROM public.staff WHERE tenant_id = a.tenant_id AND id = a.staff_id;
  v_content := convert_to(public.compliance_proposal_text(p) || E'\n\nPERNYATAAN\nSaya memeriksa usulan ini dan bertanggung jawab atas penerapannya di klinik ini.\nNama: ' || v_signer
                          || E'\nJabatan: ' || v_position || E'\nTanggal: ' || to_char(v_today, 'DD-MM-YYYY') || E'\nDicatat dengan akun: ' || v_name || E'\n', 'UTF8');
  INSERT INTO public.evidence_files (item_id, tenant_id, version, file_name, media_type, size_bytes, sha256, content, expert_name, document_date, uploaded_by, uploaded_as,
                                     uploaded_name, proposal_version, signer_position)
  VALUES (i.id, a.tenant_id, coalesce(f.version, 0) + 1, 'usulan-aplikasi-' || replace(o.key, '_', '-') || '-v' || p.version || '.txt', 'text/plain', octet_length(v_content),
          encode(sha256(v_content), 'hex'), v_content, v_signer, v_today, a.staff_id, a.role, v_name, p.version, v_position)
  RETURNING id INTO v_file;
  UPDATE public.evidence_items SET state = 'submitted', updated_at = now() WHERE id = i.id AND state <> 'submitted';
  PERFORM public.audit_append('settings_change', 'evidence_file', v_file, 'success', 'evidence_proposal_signed');
  RETURN v_file;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.evidence_adopt(text, integer, text, text, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.evidence_adopt(text, integer, text, text, boolean) TO clinic_app;--> statement-breakpoint
-- evidence_decide (from 0048_clinic_authority_wall_clock.sql): no standard end for a signed proposal, and the yearly second look
CREATE OR REPLACE FUNCTION public.evidence_decide(p_item uuid, p_file uuid, p_decision text, p_reason text, p_valid_until date)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  i public.evidence_items;
  o public.compliance_obligations;
  f public.evidence_files;
  v_valid date;
  v_name text;
  v_config text;
  v_self boolean := false;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  SELECT * INTO i FROM public.evidence_items WHERE tenant_id = a.tenant_id AND id = p_item FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: evidence not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO STRICT o FROM public.compliance_obligations WHERE key = i.obligation_key;
  IF NOT coalesce(public.compliance_may_act(a.role, o.area), false) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: this role does not decide this evidence' USING ERRCODE = '42501';
  END IF;
  IF p_decision NOT IN ('approved','rejected','revoked') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: unknown decision' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO f FROM public.evidence_files WHERE item_id = i.id ORDER BY version DESC LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: no file to decide' USING ERRCODE = 'P0002';
  END IF;
  -- The decision is about the file the decider reviewed: a newer upload since then is a conflict.
  IF p_file IS DISTINCT FROM f.id THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a newer file was uploaded' USING ERRCODE = '55000';
  END IF;
  IF p_decision = 'revoked' AND i.state <> 'approved' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: only an approved item is revoked' USING ERRCODE = '55000';
  END IF;
  -- 0326: a signed proposal in force is looked at again every January; that second approval names the same file.
  IF p_decision IN ('approved','rejected') AND public.evidence_item_status(i.id) NOT IN ('submitted','expired','rejected','revoked')
     AND NOT (p_decision = 'approved' AND f.proposal_version IS NOT NULL AND (SELECT max(x.decided_at) FROM public.evidence_approvals x WHERE x.item_id = i.id)
                < date_trunc('year', now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already decided' USING ERRCODE = '55000';
  END IF;
  -- The uploader never decides their own file, unless nobody else in the tenant could
  -- (D3: a one-owner clinic is not stuck); that approval is audited as self-approval. The
  -- check runs under the tenant's staff lock so a second decider joining at the same time
  -- is seen.
  IF p_decision IN ('approved','rejected') AND f.uploaded_by = a.staff_id THEN
    -- The same lock as every staff/role change (staff_admin_lock, 0026).
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || a.tenant_id::text, 0));
    IF public.compliance_other_decider(a.tenant_id, o.area, a.staff_id) THEN
      RAISE EXCEPTION 'ERR_APPROVER_IS_REQUESTER: the uploader cannot decide this file' USING ERRCODE = 'P0422';
    END IF;
    v_self := true;
  END IF;
  IF p_decision <> 'approved' AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: a rejection or revocation needs a reason' USING ERRCODE = '22023';
  END IF;
  IF length(coalesce(p_reason, '')) > 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason over 500 characters' USING ERRCODE = '22023';
  END IF;
  v_valid := CASE WHEN o.valid_months IS NULL OR f.proposal_version IS NOT NULL THEN p_valid_until -- 0326: a proposal is reviewed, it does not run out by itself
                  ELSE least(coalesce(p_valid_until, 'infinity'::date), ((now() AT TIME ZONE 'Asia/Jakarta')::date + make_interval(months => o.valid_months))::date) END;
  IF p_decision = 'approved' AND v_valid IS NOT NULL AND v_valid < (now() AT TIME ZONE 'Asia/Jakarta')::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: validity in the past' USING ERRCODE = '22023';
  END IF;
  v_config := public.compliance_config_version(i.tenant_id, o.config_kind);
  SELECT display_name INTO STRICT v_name FROM public.staff WHERE tenant_id = a.tenant_id AND id = a.staff_id;
  INSERT INTO public.evidence_approvals (item_id, tenant_id, file_id, config_version, decision, reason, valid_until, decided_by, decided_as, decided_name, decided_at)
  VALUES (i.id, i.tenant_id, f.id, v_config, p_decision, NULLIF(btrim(p_reason), ''), CASE WHEN p_decision = 'approved' THEN v_valid END,
          a.staff_id, a.role, v_name, clock_timestamp());
  UPDATE public.evidence_items
     SET state = p_decision, valid_until = CASE WHEN p_decision = 'approved' THEN v_valid ELSE valid_until END,
         config_version = CASE WHEN p_decision = 'approved' THEN v_config ELSE config_version END, updated_at = now()
   WHERE id = i.id;
  PERFORM public.audit_append('approval', 'evidence_item', i.id, 'success',
          CASE WHEN v_self THEN 'self_' ELSE '' END ||
          CASE p_decision WHEN 'approved' THEN 'evidence_approved' WHEN 'rejected' THEN 'evidence_rejected' ELSE 'evidence_revoked' END);
  RETURN p_decision;
END
$function$;--> statement-breakpoint
-- Plain names: the item is the rule, not the paper of an adviser.
UPDATE public.compliance_obligations o SET label = x.label FROM (VALUES
  ('tax_advice', 'PPN per jenis layanan dan produk'),
  ('tax_advice_deposit', 'PPN atas DP reservasi (klinik PKP)'),
  ('coretax_retail_advice', 'PPN penjualan digunggung dan masa pajaknya'),
  ('commission_tax_advice', 'Pajak komisi yang dipotong dan cara mencatatnya'),
  ('commission_same_money_advice', 'Komisi dari uang yang sama diperhitungkan penuh'),
  ('posting_map_signoff', 'Pemetaan akun pembukuan'),
  ('ledger_opening_signoff', 'Saldo awal pembukuan')
) AS x(key, label) WHERE o.key = x.key;--> statement-breakpoint
-- Version 1 of each text (DECIDED-q-tax.md, 24 December 2026). A change is a new version, never an update.
INSERT INTO public.compliance_proposals (obligation_key, version, title, researched_on, body) VALUES
  ('tax_advice', 1, 'PPN per jenis layanan dan produk', '2026-12-24', '{"rule": ["Klinik yang belum PKP tidak memungut PPN.", "Klinik PKP memungut PPN efektif 11 persen. Harga sudah termasuk PPN, jadi PPN = harga x 11/111, dibulatkan ke rupiah.", "Skin care dan barang lain yang dibawa pulang pasien: kena PPN.", "Perawatan kecantikan tanpa tenaga kesehatan, misalnya facial: kena PPN.", "Tindakan estetika oleh dokter atau perawat, misalnya laser, peeling, botox, filler: dua pandangan ada. Pandangan pertama: jasa kecantikan, kena PPN (jawaban Kring Pajak 2023). Pandangan kedua: pelayanan kesehatan medis yang dibebaskan (PP 49/2022 Pasal 11 menyebut dokter, perawat dan klinik kesehatan). Usulan aplikasi: kena PPN, karena kekurangan pungut ditanggung klinik.", "Pelayanan medis untuk keluhan dan diagnosis oleh tenaga kesehatan, tercatat di rekam medis: diusulkan dibebaskan. Syarat keluhan dan diagnosis adalah kehati-hatian kami, bukan bunyi undang-undang.", "Paket mengikuti kategori tiap isinya. Bila ragu: kena PPN."], "effect": ["Owner dapat mencatat klinik sebagai PKP dan tanggal mulainya.", "Sejak tanggal itu tagihan memuat PPN menurut kategori tiap layanan dan produk. Tagihan lama tidak berubah."], "duties": ["Mendaftarkan PKP dan melaporkan SPT Masa PPN di Coretax.", "Meninjau kategori pajak tiap layanan, dan menulis dasar serta nama penanggung jawab untuk yang dibebaskan."], "sources": ["UU 7/2021 (HPP) Pasal 16B ayat (1a) huruf j, dibaca", "PP 49/2022 Pasal 10 dan 11, dibaca", "PMK 131/2024 Pasal 3 ayat (2) dan (3), dibaca", "PP 44/2022 Pasal 17 ayat (1), dibaca", "DDTCNews 22 Agustus 2023 tentang jawaban Kring Pajak, sumber kedua", "Putusan Pengadilan Pajak Put.59938 dan 59943/PP/M.VA/16/2015, ringkasan, aturan lama"], "confidence": "Tinggi untuk barang dan tarif. Sedang sampai tinggi untuk perawatan tanpa tenaga kesehatan. Rendah sampai sedang untuk tindakan estetika oleh dokter atau perawat: belum ditemukan penegasan DJP tahun 2025 atau 2026.", "change": "Ubah kategori pajak pada layanan atau produk. Perubahan berlaku untuk tagihan berikutnya."}'::jsonb),
  ('tax_advice_deposit', 1, 'PPN atas DP reservasi', '2026-12-24', '{"rule": ["Bila pembayaran diterima sebelum layanan diberikan, PPN terutang saat pembayaran diterima.", "DP untuk layanan yang kena PPN sudah termasuk PPN: DP x 11/111.", "DP yang hangus menjadi pendapatan lain tanpa bagian PPN-nya. PPN itu tetap terutang.", "DP yang benar-benar dikembalikan ke pasien mengurangi PPN."], "effect": ["Klinik PKP dapat menerima DP untuk layanan yang kena PPN.", "PPN dicatat pada hari DP diterima, bukan pada hari layanan."], "duties": ["Memasukkan PPN atas DP ke masa pajak saat DP diterima.", "Menyimpan bukti pengembalian DP."], "sources": ["UU PPN Pasal 11 ayat (2) dalam UU 42/2009, dibaca", "PER-11/PJ/2025 Pasal 53, dibaca", "PSAK 115 (IFRS 15), sumber kedua"], "confidence": "Tinggi untuk saat terutang. Sedang untuk PPN atas DP yang hangus.", "change": "Cabut persetujuan ini untuk berhenti menerima DP yang kena PPN. DP yang sudah diterima tetap seperti tercatat."}'::jsonb),
  ('coretax_retail_advice', 1, 'PPN penjualan digunggung dan masa pajaknya', '2026-12-24', '{"rule": ["Penjualan ke pasien sebagai konsumen akhir dilaporkan digunggung, tanpa identitas pasien.", "PPN masuk ke masa pajak saat uang diterima atau saat layanan atau produk diserahkan, mana yang lebih dulu.", "Satu baris file untuk satu baris tagihan. Baris yang dibayar bertahap di dua bulan muncul di kedua bulan sebesar bagiannya.", "Penjualan yang sudah dibuatkan faktur sendiri di Coretax tidak ikut digunggung."], "effect": ["File Coretax dapat dibuat, dan isinya mengikuti PPN yang tercatat di buku.", "Bulan yang filenya sudah dibuat tidak berubah. Selisihnya dibetulkan di SPT."], "duties": ["Mengunggah file ke Coretax dan mencocokkannya dengan SPT Masa PPN.", "Membetulkan SPT bila ada koreksi untuk bulan yang sudah dilaporkan."], "sources": ["UU PPN Pasal 11 ayat (1) dan (2) dalam UU 42/2009, dibaca", "PP 44/2022, dibaca", "PER-11/PJ/2025 Pasal 51 sampai 54, dibaca"], "confidence": "Tinggi untuk saat terutang. Sedang untuk cara menampilkan pembayaran bertahap: tidak ditemukan teks resmi tentang tanggal uang muka di file ini.", "change": "Dasar penentuan masa tersimpan pada tiap file, jadi pilihan lain dapat berlaku mulai bulan berikutnya."}'::jsonb),
  ('commission_tax_advice', 1, 'Pajak komisi yang dipotong dan cara mencatatnya', '2026-12-24', '{"rule": ["Pegawai tetap: komisi digabung dengan gaji bulan itu dan dihitung dengan tarif efektif. Aplikasi hanya menyerahkan komisi bruto, tanpa usulan pajak.", "Pegawai tidak tetap: finance menghitung menurut cara pembayarannya. Aplikasi hanya menyerahkan komisi bruto.", "Bukan pegawai, misalnya dokter mitra: tarif Pasal 17 x 50 persen x bruto bulan itu, tidak digabung antarbulan. Aplikasi mengusulkan jumlahnya, finance memastikan.", "Untuk dokter mitra, bruto adalah jasa dokter yang dibayar pasien sebelum bagian klinik.", "Dokter yang menagih lewat PT atau CV sendiri tidak dipotong PPh 21."], "effect": ["Halaman pembayaran komisi meminta pajak per orang, dan untuk bukan pegawai menampilkan usulan dengan hitungannya.", "Pajak yang dipotong dicatat sebagai Utang PPh 21 dan tampil di slip komisi.", "Pajak yang salah dibetulkan dengan catatan baru, tidak ditimpa."], "duties": ["Membuat bukti potong di Coretax.", "Menyetor paling lambat tanggal 15 dan melaporkan SPT Masa paling lambat tanggal 20 bulan berikutnya."], "sources": ["PMK 168/2023 Pasal 3, 5, 12, 15, 16, 19, 20 dan Lampiran, dibaca", "PP 58/2023 Pasal 2, dibaca", "PER-11/PJ/2025 Pasal 6, 7 dan 12 yang diubah PER-12/PJ/2026, dibaca", "PMK 81/2024 Pasal 94 dan 171, dibaca", "DDTCNews 13 Maret 2026 tentang dasar jasa dokter, sumber kedua"], "confidence": "Tinggi untuk status, tarif dan dasar jasa dokter. Sedang untuk bulan pajak (disetujui atau dibayar, mana yang lebih dulu) dan untuk membagi harga paket yang menyatu.", "change": "Tarif tersimpan dengan tanggal mulai berlaku. Pembayaran lama tidak dihitung ulang."}'::jsonb),
  ('commission_same_money_advice', 1, 'Komisi dari uang yang sama diperhitungkan penuh', '2026-12-24', '{"rule": ["Komisi yang sudah dibayar untuk tindakan yang kemudian batal menjadi piutang ke staf dan diambil dari komisi berikutnya.", "Potongan paling banyak separuh dari tiap pembayaran, dihitung bersama potongan lain dalam pembayaran itu.", "Untuk pegawai, potongan karena utang memerlukan kesepakatan tertulis. Kelebihan bayar upah tidak memerlukan persetujuan.", "Untuk mitra yang bukan pegawai, kontraknya yang menentukan.", "Uang yang sama yang kembali, misalnya tindakan diulang, diperhitungkan penuh dan ditampilkan terpisah."], "effect": ["Komisi yang kembali karena uang yang sama tidak dibayar dua kali.", "Batas separuh tetap berlaku untuk potongan utang."], "duties": ["Menyimpan kesepakatan tertulis dengan pegawai.", "Menghitung juga potongan yang dilakukan lewat gaji."], "sources": ["PP 36/2021 Pasal 63 dan 65, dibaca", "UU 27/2026 Pasal 310 dan 312, dibaca"], "confidence": "Tinggi untuk batas separuh dan kesepakatan tertulis. Sedang untuk menyebut komisi yang kembali sebagai kelebihan bayar upah. Aturan upah baru diharapkan paling lambat 28 Oktober 2027.", "change": "Cabut persetujuan ini untuk berhenti memperhitungkan penuh. Potongan yang sudah terjadi tetap tercatat."}'::jsonb),
  ('posting_map_signoff', 1, 'Pemetaan akun pembukuan', '2026-12-24', '{"rule": ["Pembukuan memakai dasar akrual, Rupiah, dan Bahasa Indonesia, dan disimpan 10 tahun di Indonesia.", "SAK EP adalah bentuk yang umum untuk PT seukuran klinik. SAK EMKM masih boleh untuk usaha kecil.", "Paket, DP dan saldo pasien adalah kewajiban. Pendapatan diakui per layanan yang dilakukan atau produk yang diserahkan.", "Nilai paket yang tidak terpakai pindah ke saldo pasien dan tidak menjadi pendapatan."], "effect": ["Akun yang dipakai tiap kejadian dianggap sesuai untuk klinik ini, dan jurnal dapat diekspor setelah buku resmi dimulai.", "Bila pemetaan akun berubah, versi barunya dibaca dan disetujui lagi."], "duties": ["Memeriksa daftar akun di Jurnal & Buku Besar sebelum menandatangani.", "Menyusun laporan tahunan dan SPT Tahunan. Audit wajib bila aset atau peredaran usaha mencapai Rp50 miliar."], "sources": ["UU KUP Pasal 28 ayat (4), (5), (6) dan (11), dibaca", "UU 8/1997 Pasal 11, dibaca", "UU 40/2007 Pasal 66 sampai 68, dibaca", "KPMG SAK Indonesia Oktober 2026 dan DDTCNews tentang SAK EP, sumber kedua"], "confidence": "Tinggi untuk kewajiban pembukuan. Sedang untuk rincian SAK EP, karena teks resminya tidak tersedia bagi kami.", "change": "Akun yang diubah menghasilkan versi pemetaan baru yang perlu ditandatangani lagi. Ganti metode atau tahun buku perlu persetujuan DJP dan tidak tersedia di aplikasi."}'::jsonb),
  ('ledger_opening_signoff', 1, 'Saldo awal pembukuan', '2026-12-24', '{"rule": ["Buku resmi mulai pada hari pertama sebuah bulan, sebaiknya 1 Januari.", "Angka saldo awal berasal dari catatan klinik sendiri: kas, bank, persediaan, utang, dan kewajiban ke pasien.", "Selisihnya masuk ke ekuitas saldo awal.", "Sampai buku resmi dimulai, semua laporan berlabel Pratinjau. Laporan aplikasi tidak pernah disebut sudah diaudit."], "effect": ["Angka saldo awal yang tersimpan sekarang dianggap benar, dan Owner dapat memulai buku resmi.", "Bila angkanya disimpan ulang, persetujuan ini tidak berlaku lagi dan perlu diulang."], "duties": ["Mencocokkan saldo awal dengan rekening bank, hitungan kas dan hitungan stok.", "Menyimpan bukti angka itu selama 10 tahun."], "sources": ["UU KUP Pasal 28, dibaca", "UU 8/1997 Pasal 11, dibaca"], "confidence": "Tinggi.", "change": "Setelah buku dimulai, kesalahan saldo awal dibetulkan dengan jurnal koreksi di bulan yang terbuka."}'::jsonb);
