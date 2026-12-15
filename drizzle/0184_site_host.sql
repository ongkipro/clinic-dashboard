-- HYG-AUDIT-93 (DEC-219): the KlinikMu site renders from src/app/klinikmu (src/lib/hosts.ts SITE_ROUTE), which no host serves
-- directly. 'klinikmu' joins the reserved slugs so no tenant can publish /klinikmu on the booking host, where that path would
-- otherwise resolve to the static site route rather than the tenant's /{slug} page. Only the array changes (0173 body plus one
-- value); CREATE OR REPLACE keeps the grants. Parity with RESERVED_SEGMENTS: tests/public/site.test.ts.
-- A tenant site already on the slug would be stranded (the 0136 guard refuses every write to a reserved slug and rows are never
-- deleted), so stop here: rename that site by hand first.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.public_sites WHERE slug = 'klinikmu') THEN
    RAISE EXCEPTION 'ERR_SLUG_RESERVED: public_sites already has slug klinikmu; rename that site before 0184 (HYG-AUDIT-93)';
  END IF;
END $$;
--> statement-breakpoint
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
    'media','klinikmu'
  ]::text[];
$$;
