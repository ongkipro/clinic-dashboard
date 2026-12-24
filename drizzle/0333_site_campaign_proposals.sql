-- 0333_site_campaign_proposals: q-privacy
-- Decisions 1, 7 and 15 (DECIDED-q-privacy.md): the clinic's owner answers for the site and for campaigns, with name and date, instead of a lawyer's paper.
-- 1. The three built-in site texts, version 2 (word for word with src/modules/public-site/legal-templates.ts). A published site keeps its stored text until it
--    is published again. klinik.masa_kontak prints the clinic's own clearing period (0334); without a rule the page does not promise one.
-- 2. campaign_sending gets its own obligation: switching on the site no longer switches on campaigns. An approval of public_site_counsel given before now
--    opens the site only.
-- 3. Both obligations get the app's researched proposal (0326); a lawyer's paper may still be uploaded instead.
-- Expand only: rows, labels and three replaced bodies (0228, 0326, 0140).
CREATE OR REPLACE FUNCTION public._site_canonical_legal_pages(p_vars jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_kind text;
  v_ver integer;
  v_tpl text;
  v_sha text;
  v_rendered text;
  v_out jsonb := '{}'::jsonb;
  v_defaults jsonb := jsonb_build_object(
    'kebijakan-privasi',
    E'Kebijakan Privasi {{klinik.nama}}\n\nKebijakan ini menjelaskan data pribadi apa yang dikumpulkan {{klinik.nama}}, untuk apa, siapa yang menerimanya, berapa lama disimpan, dan apa hak Anda.\n\n1. Siapa yang bertanggung jawab\n{{klinik.nama}}, {{klinik.alamat}}, adalah pengendali data pribadi Anda. Untuk pertanyaan atau permintaan tentang data, hubungi Petugas Pelindungan Data kami lewat WhatsApp {{klinik.kontak}} atau surat ke alamat tersebut.\n\n2. Data yang kami kumpulkan\n- Data diri: nama, tanggal lahir, jenis kelamin, alamat, nomor WhatsApp, dan nomor identitas bila diperlukan.\n- Data kesehatan: keluhan, riwayat kesehatan, alergi, hasil pemeriksaan, tindakan, obat, dan foto area yang dirawat. Data ini hanya kami minta untuk melayani Anda.\n- Data kunjungan dan pembayaran: jadwal, layanan yang dipilih, tagihan, cara bayar, paket, dan saldo.\n- Pesan yang Anda kirim kepada kami, termasuk lewat WhatsApp atau formulir iklan.\n- Data orang tua atau wali, bila pasien belum berusia 18 tahun.\n\nData diri dan kesehatan yang ditandai wajib diperlukan agar kami dapat melayani Anda dengan aman. Data lain boleh tidak Anda isi.\n\n3. Untuk apa data dipakai dan dasarnya\n- Booking, pemeriksaan, tindakan, dan kontrol: untuk memenuhi permintaan Anda dan kewajiban kami sebagai fasilitas kesehatan.\n- Rekam medis dan laporan yang diwajibkan pemerintah: karena diwajibkan peraturan.\n- Pembayaran dan pembukuan: untuk memenuhi transaksi dengan Anda dan kewajiban pajak.\n- Pengingat jadwal dan pesan perawatan: untuk layanan yang Anda pesan.\n- Pesan promo dan foto untuk publikasi: hanya bila Anda memberi izin. Setiap izin terpisah. Menolaknya tidak mengurangi layanan yang Anda terima.\n\n4. Siapa yang menerima data\n- Staf kami, sebatas yang diperlukan untuk tugasnya.\n- {{vendor.nama}}, yang menyediakan dan merawat sistem klinik atas perintah kami.\n- WhatsApp, saat Anda berkirim pesan dengan kami. Saat diproses, pesan dapat berada di server di luar Indonesia. Kami tidak mengirim isi rekam medis lewat WhatsApp.\n- Penyedia pembayaran, sebatas data pembayaran.\n- Kementerian Kesehatan dan instansi lain, bila diwajibkan peraturan.\n- Fasilitas kesehatan lain, bila Anda dirujuk atau memintanya.\nKami tidak menjual data Anda.\n\n5. Berapa lama data disimpan\n- Rekam medis: paling singkat 25 tahun sejak kunjungan terakhir Anda, sesuai Permenkes 24 Tahun 2022.\n- Data pembayaran dan pembukuan: 10 tahun.\n- Pesan dan data orang yang belum pernah menjadi pasien: {{klinik.masa_kontak}}.\nData dapat disimpan lebih lama bila masih ada pembayaran, keluhan, atau sengketa yang belum selesai.\n\n6. Hak Anda\nAnda berhak:\n- mengetahui dan melihat data Anda, serta meminta salinannya;\n- memperbaiki data yang salah atau belum lengkap;\n- menarik izin yang pernah Anda berikan;\n- membatasi atau menunda pemakaian data tertentu;\n- meminta data dihapus, sepanjang tidak wajib kami simpan;\n- mengajukan keberatan, pengaduan, dan tuntutan ganti rugi sesuai peraturan.\nKami menjawab permintaan Anda paling lambat 3 x 24 jam sejak diterima. Kami perlu memastikan identitas Anda terlebih dahulu. Catatan medis tidak dihapus dari rekam medis; bila ada yang salah, perbaikannya dicatat bersama catatan lama.\n\n7. Berhenti menerima promo\nBalas BERHENTI atau STOP pada pesan promo kami, atau beri tahu staf kami. Pengingat jadwal yang Anda pesan tetap dikirim.\n\n8. Keamanan\nData hanya dapat dibuka oleh staf yang berwenang, dan pembukaan rekam medis tercatat. Bila terjadi kebocoran yang mengenai data Anda, kami memberi tahu Anda secara tertulis paling lambat 3 x 24 jam sejak kami mengetahuinya.\n\n9. Perubahan kebijakan\nBila kebijakan ini berubah, versi barunya kami umumkan di halaman ini sebelum berlaku. Perubahan penting juga kami sampaikan kepada pasien. Pemakaian data untuk tujuan baru yang memerlukan izin kami mintakan izinnya lebih dulu.\n\n10. Pengaduan\nSampaikan lebih dulu kepada kami lewat WhatsApp {{klinik.kontak}}. Anda juga dapat mengadu kepada instansi pemerintah yang mengawasi pelindungan data pribadi.',
    'syarat-ketentuan',
    E'Syarat dan Ketentuan {{klinik.nama}}\n\n1. Tentang situs ini\nSitus ini memuat informasi layanan {{klinik.nama}}, {{klinik.alamat}}. Informasi di sini bersifat umum dan tidak menggantikan pemeriksaan dokter.\n\n2. Booking\nIsi booking dengan data yang benar dan nomor WhatsApp yang aktif. Booking berlaku setelah Anda menerima konfirmasi. Yang berlaku adalah aturan yang ditampilkan saat Anda memesan.\n\n3. Harga\nHarga yang tampil adalah harga saat Anda membuka halaman. Harga akhir bergantung pada tindakan, jumlah, dan produk yang disetujui bersama dokter. Kami memberi tahu perkiraan biayanya sebelum tindakan dimulai.\n\n4. Pemeriksaan dokter\nDokter menentukan apakah suatu tindakan sesuai untuk Anda. Dokter dapat menyarankan tindakan lain, menunda, atau tidak melakukan tindakan demi keselamatan Anda. Anda boleh bertanya, meminta waktu, dan menolak.\n\n5. Hasil\nHasil setiap orang berbeda dan tidak dapat dijanjikan. Risiko dan pilihan lain dijelaskan sebelum Anda menyetujui tindakan.\n\n6. Usia\nPasien yang belum berusia 18 tahun datang bersama orang tua atau wali, yang menandatangani persetujuan.\n\n7. Kesehatan Anda\nBeri tahu kami tentang alergi, kehamilan, menyusui, penyakit, obat yang diminum, dan tindakan sebelumnya. Informasi ini diperlukan untuk keselamatan Anda.\n\n8. Pembayaran, paket, dan produk\nAnda menerima tagihan untuk setiap pembayaran. Syarat paket, termasuk cara menghitung sesi yang belum dipakai, disampaikan sebelum Anda membeli. Bila produk yang Anda terima salah, rusak, atau kedaluwarsa, hubungi kami untuk penukaran atau pengembalian uang.\n\n9. Perubahan dan pembatalan\nAturannya ada di halaman Kebijakan Pembatalan.\n\n10. Keluhan\nSampaikan keluhan lewat WhatsApp {{klinik.kontak}} atau langsung di klinik. Kami mencatatnya dan memberi tahu langkah berikutnya. Bila tidak selesai, Anda dapat menempuh jalur penyelesaian sengketa konsumen atau jalur lain sesuai peraturan.\n\n11. Tanggung jawab\nTidak ada bagian dari syarat ini yang mengurangi hak Anda menurut peraturan atau menghapus tanggung jawab klinik atas kesalahannya.\n\n12. Keadaan darurat\nWhatsApp dan situs ini bukan layanan darurat. Bila Anda sesak napas, penglihatan terganggu, nyeri hebat, atau kulit berubah pucat atau kebiruan setelah tindakan, segera ke instalasi gawat darurat terdekat dan hubungi kami.',
    'kebijakan-pembatalan',
    E'Kebijakan Pembatalan dan Perubahan Jadwal {{klinik.nama}}\n\n1. Mengubah atau membatalkan\nHubungi kami lewat WhatsApp {{klinik.kontak}} secepatnya, agar jam itu dapat dipakai pasien lain. Mengubah atau membatalkan jadwal tidak dikenai biaya tambahan. Untuk DP, lihat nomor 3.\n\n2. Datang terlambat\nBeri tahu kami bila Anda terlambat. Kami usahakan tetap melayani. Bila waktunya tidak cukup, kami tawarkan jam atau hari lain.\n\n3. Uang muka (DP)\nSebagian layanan memakai DP. Jumlahnya ditampilkan sebelum Anda memesan. DP adalah bagian dari harga layanan, bukan biaya tambahan. Aturan DP yang berlaku untuk Anda adalah yang ditampilkan saat Anda memesan.\n\n4. Bila klinik mengubah jadwal\nBila kami membatalkan atau memindahkan jadwal, bila dokter menunda tindakan, atau bila Anda tidak jadi setelah penjelasan dokter, Anda memilih: memakai DP untuk tanggal lain, atau menerima uangnya kembali paling lama 7 hari sejak Anda memintanya.\n\n5. Tindakan yang sudah dibayar tetapi belum dilakukan\nTindakan yang belum dilakukan dapat dijadwalkan ulang, dipindahkan ke saldo, atau diminta kembali uangnya. Sesi paket yang belum dipakai dihitung menurut syarat paket yang Anda terima saat membeli.\n\n6. Cara menerima uang kembali\nHubungi WhatsApp {{klinik.kontak}} atau datang ke {{klinik.alamat}}. Kami memeriksa pembayaran dan identitas Anda, lalu memberi tahu jumlah dan tanggal pengembaliannya.'
  );
BEGIN
  -- 0228 (ACCESS-30): people must be able to reach the clinic electronically about their data.
  IF coalesce(p_vars->>'klinik.kontak', '') !~ '[0-9]{6}' THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: no electronic contact' USING ERRCODE = '22023';
  END IF;
  FOREACH v_kind IN ARRAY ARRAY['kebijakan-privasi','syarat-ketentuan','kebijakan-pembatalan'] LOOP
    SELECT t.version, t.body INTO v_ver, v_tpl
      FROM public.vendor_legal_templates t
     WHERE t.kind = v_kind AND t.is_active = true
     LIMIT 1;
    IF NOT FOUND THEN
      v_ver := 2; -- the built-in text of 0333; the first one was 1
      v_tpl := v_defaults->>v_kind;
    END IF;
    IF v_tpl IS NULL OR length(btrim(v_tpl)) < 20 OR v_tpl ~ '[<>]' THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: invalid legal template for %', v_kind USING ERRCODE = '22023';
    END IF;
    v_sha := encode(sha256(convert_to(v_tpl, 'UTF8')), 'hex');
    v_rendered := replace(
      replace(
        replace(
          replace(
            replace(v_tpl, '{{klinik.nama}}', coalesce(p_vars->>'klinik.nama', '')),
            '{{klinik.alamat}}', coalesce(p_vars->>'klinik.alamat', '')
          ),
          '{{klinik.kontak}}', coalesce(p_vars->>'klinik.kontak', '')
        ),
        '{{klinik.email}}', coalesce(p_vars->>'klinik.email', '')
      ),
      '{{vendor.nama}}', coalesce(p_vars->>'vendor.nama', '')
    );
    v_rendered := replace(v_rendered, '{{klinik.masa_kontak}}', coalesce(nullif(p_vars->>'klinik.masa_kontak', ''), 'sampai Anda meminta kami menghapusnya'));
    v_out := v_out || jsonb_build_object(
      v_kind,
      jsonb_build_object(
        'kind', v_kind,
        'version', v_ver,
        'templateSha256', v_sha,
        'body', v_rendered
      )
    );
  END LOOP;
  RETURN v_out;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public._vendor_validate_template_body(p_body text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_stripped text;
BEGIN
  IF p_body IS NULL OR length(btrim(p_body)) < 20 OR length(p_body) > 50000 THEN
    RETURN false;
  END IF;
  IF p_body ~ '[<>]' THEN
    RETURN false;
  END IF;
  v_stripped := regexp_replace(
    p_body,
    '\{\{(klinik\.(nama|alamat|kontak|email|masa_kontak)|vendor\.nama)\}\}',
    '',
    'g'
  );
  RETURN v_stripped !~ '[{}]';
END
$$;
--> statement-breakpoint
-- Who has not looked at it follows the subject; the tax and accounting texts stay word for word.
CREATE OR REPLACE FUNCTION public.compliance_proposal_text(p public.compliance_proposals) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT concat_ws(E'\n', 'USULAN APLIKASI', p.title, 'Versi ' || p.version || ', disusun ' || to_char(p.researched_on, 'DD-MM-YYYY'),
    'Usulan ini hasil riset penyusun aplikasi. Belum diperiksa ' || CASE (SELECT o.area FROM public.compliance_obligations o WHERE o.key = p.obligation_key)
      WHEN 'legal' THEN 'advokat' WHEN 'privacy' THEN 'advokat' WHEN 'clinical' THEN 'dokter atau apoteker' WHEN 'operations' THEN 'dokter atau apoteker'
      ELSE 'akuntan, konsultan pajak,' END || ' atau instansi.',
    '', 'ATURAN YANG DIPAKAI', (SELECT string_agg('- ' || x, E'\n' ORDER BY n) FROM jsonb_array_elements_text(p.body -> 'rule') WITH ORDINALITY t(x, n)),
    '', 'YANG BERUBAH DI APLIKASI', (SELECT string_agg('- ' || x, E'\n' ORDER BY n) FROM jsonb_array_elements_text(p.body -> 'effect') WITH ORDINALITY t(x, n)),
    '', 'YANG TETAP TUGAS KLINIK', (SELECT string_agg('- ' || x, E'\n' ORDER BY n) FROM jsonb_array_elements_text(p.body -> 'duties') WITH ORDINALITY t(x, n)),
    '', 'SUMBER', (SELECT string_agg('- ' || x, E'\n' ORDER BY n) FROM jsonb_array_elements_text(p.body -> 'sources') WITH ORDINALITY t(x, n)),
    '', 'TINGKAT KEYAKINAN', p.body ->> 'confidence', '', 'CARA MENGUBAH NANTI', p.body ->> 'change')
$$;
--> statement-breakpoint
UPDATE public.compliance_obligations SET label = 'Isi dan teks situs klinik' WHERE key = 'public_site_counsel';
--> statement-breakpoint
INSERT INTO public.compliance_obligations (key, scope, label, area, config_kind, valid_months) VALUES ('campaign_rules', 'tenant', 'Isi dan aturan pesan kampanye', 'legal', NULL, 12);
--> statement-breakpoint
UPDATE public.feature_gates SET obligation_key = 'campaign_rules' WHERE key = 'campaign_sending' AND obligation_key = 'public_site_counsel';
--> statement-breakpoint
INSERT INTO public.compliance_proposals (obligation_key, version, title, researched_on, body) VALUES
  ('public_site_counsel', 1, 'Isi dan teks situs klinik', '2026-12-24', '{"rule": ["Situs memuat Kebijakan Privasi, Syarat dan Ketentuan, dan Kebijakan Pembatalan dengan teks bawaan versi 2. Nama, alamat, dan WhatsApp klinik terisi dari data cabang.", "Teks perawatan menjelaskan layanan dengan benar dan berdasar bukti, beserta risikonya. Harga biasa boleh ditampilkan dengan yang termasuk di dalamnya.", "Tidak ada kata terbaik atau nomor satu, perbandingan dengan klinik lain, janji hasil, diskon, testimoni, dan foto sebelum sesudah sebagai promosi.", "Tidak menyebut obat resep, merek toksin botulinum, dan merek filler atau alat yang hanya dipakai tenaga medis.", "Gelar dokter hanya di halaman profil dokter sebagai informasi, tidak di kalimat promosi."], "effect": ["Situs klinik dapat diterbitkan. Teks tiap perawatan tetap ditinjau Penanggung Jawab Klinik dulu, dan kata yang dilarang tetap ditolak.", "Kirim kampanye tidak ikut aktif. Itu diaktifkan sendiri di Isi dan aturan pesan kampanye."], "duties": ["Membaca ketiga halaman itu sebelum menerbitkan, dan memastikan penerima data yang disebut sesuai dengan yang dipakai klinik.", "Memberi tahu pengunjung bila klinik memakai piksel iklan. Aplikasi meminta izin pengunjung lebih dulu.", "Menjawab permintaan tentang data pribadi paling lambat 3 x 24 jam."], "sources": ["Permenkes 1787/2010 Pasal 4, 5, 8, 10, dan 14, dibaca", "UU 27/2022 Pasal 21, 42 sampai 46, dibaca", "PP 33/2026 Pasal 62, 81 sampai 87, dibaca dari salinan tidak resmi", "PP 80/2019 Pasal 52, 53, dan 55, dibaca", "UU 8/1999 Pasal 4, 7, 8, 9, 10, dan 18, dibaca", "PP 28/2024 Pasal 424, dibaca"], "confidence": "Tinggi untuk isi ketiga halaman dan kata yang dilarang. Sedang untuk gelar dokter di halaman profil. Rendah untuk seberapa sering aturan iklan ini ditegakkan.", "change": "Cabut persetujuan ini untuk menutup situs. Teks baru menjadi versi baru dan berlaku setelah situs diterbitkan lagi. Pendapat advokat boleh diunggah kapan saja, tetapi tidak wajib."}'::jsonb),
  ('campaign_rules', 1, 'Isi dan aturan pesan kampanye', '2026-12-24', '{"rule": ["Pesan promo hanya dikirim ke pasien 18 tahun ke atas yang memberi izin terpisah, dan kotak izinnya awalnya kosong.", "Pesan dikirim pukul 07.00 sampai 21.00 waktu klinik. BERHENTI atau STOP langsung berlaku.", "Setiap pesan promo ditutup dengan cara berhenti.", "Permenkes 1787/2010 melarang iklan layanan kesehatan yang memuat diskon, testimoni, janji hasil, perbandingan, atau obat resep. Belum ada kepastian apakah aturan ini juga mengenai pesan pribadi kepada pasien yang sudah memberi izin. Contoh pesan dari produk tidak memuat diskon.", "Pesan tidak memuat keluhan, diagnosis, atau tindakan pasien."], "effect": ["Kampanye yang sudah disusun dapat dikirim ke pasien yang memberi izin.", "Pengingat jadwal dan pesan perawatan tidak berubah. Situs klinik diatur terpisah."], "duties": ["Dengan mengaktifkan kampanye, klinik bertanggung jawab atas isi pesan yang dikirim.", "Membaca isi setiap kampanye sebelum dikirim. Aplikasi hanya memperingatkan kata diskon, tidak memblokirnya.", "Menjawab pasien yang masih menerima promo setelah berhenti."], "sources": ["UU 27/2022 Pasal 22 dan 40, dibaca", "PP 33/2026 Pasal 35, 37, dan 90 sampai 92, dibaca dari salinan tidak resmi", "Permenkes 1787/2010 Pasal 1, 5, dan 7, dibaca", "POJK 22/2023 Pasal 39 sebagai pembanding jam kirim, aturan sektor keuangan"], "confidence": "Tinggi untuk izin dan berhenti. Sedang untuk jam kirim dan diskon.", "change": "Cabut persetujuan ini untuk menghentikan kampanye. Izin pasien dan situs tidak berubah."}'::jsonb);
