-- 0414_reserve_sign_in_words: a-edges
-- Words people type for the sign-in (/login, /lupa-password, /daftar) join the reserved slugs (src/lib/hosts.ts ALIASES and RESERVED_SEGMENTS;
-- parity: tests/public/site.test.ts): no clinic can own an address that looks like our sign-in. Newest body before this: 0237.
CREATE OR REPLACE FUNCTION public.public_site_reserved_slugs() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY[
    'aftercare','antrean','api','apotek','audit','ekspor','hari-ini','jadwal',
    'jadwal-staf','kampanye','kasir','katalog','keluhan','kepatuhan','keuangan',
    'komisi','laporan','layanan','lead','logbook','masuk','otomasi','pasien',
    'pasienku','pembelian','pemeriksaan','pendampingan','pengaturan','pengguna-akses',
    'permintaan','persetujuan','persetujuan-tindakan','pesan','piutang','privasi',
    'ringkasan','ruang','satusehat','saya','simulasi','situs','staf','stok',
    'templat','vendor','verifikasi','terkunci','aktifkan-2fa','dev','undangan','layar-antrean',
    'media','klinikmu','ajukan-demo','pelimpahan','salinan-rekam-medis',
    'login','signin','sign-in','lupa-password','lupa-kata-sandi','forgot-password','reset-password',
    'daftar','register','signup','sign-up'
  ]::text[];
$$;
