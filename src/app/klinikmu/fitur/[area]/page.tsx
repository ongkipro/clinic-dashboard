// KlinikMu /fitur/{area} on SITE_HOST: one page per area of the product, each in the form its subject needs (../_*.tsx). An area that is not in the
// list never gets here: the host's allow-list is exact (src/lib/hosts.ts SITE_PAGES).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { ComponentType } from "react";
import { AREAS } from "../../_areas";
import { Closing, crumbs, Ld } from "../../_parts";
import { SiteShell, siteIdentity } from "../../_shell";
import { siteMeta } from "../../_site";
import { Jadwal } from "../_jadwal";
import { Kasir } from "../_kasir";
import { Komisi } from "../_komisi";
import { Pesan } from "../_pesan";
import { Rekam } from "../_rekam";
import { Stok } from "../_stok";

const PAGES: Record<string, { Page: ComponentType; end: string; text: string }> = {
  "jadwal-booking": { Page: Jadwal, end: "Bawa jadwal tersibuk Anda", text: "Ceritakan hari yang paling sering kacau. Kami menyusunnya di klinik contoh saat demo." },
  "rekam-medis": { Page: Rekam, end: "Ajak dokter Anda melihatnya", text: "Dokter bisa mencoba lembar pemeriksaan dengan pasien contoh, dari keluhan sampai tanda tangan." },
  "kasir-paket": { Page: Kasir, end: "Coba dengan paket yang Anda jual", text: "Sebutkan satu paket dan cara pasien membayarnya. Kami tunjukkan tagihannya saat demo." },
  "stok-apotek": { Page: Stok, end: "Pilih satu bahan yang sering hilang", text: "Kami ikuti bahan itu bersama Anda, dari penerimaan sampai ruang tindakan." },
  "komisi-keuangan": { Page: Komisi, end: "Bawa aturan komisi klinik Anda", text: "Kami masukkan aturannya ke klinik contoh, lalu Anda periksa hasil hitungannya." },
  "pesan-pasien": { Page: Pesan, end: "Berapa pasien yang tidak kembali?", text: "Saat demo kami tunjukkan daftar yang dibuka tim Anda setiap pagi." },
};

type Props = { params: Promise<{ area: string }> };
const find = async (params: Props["params"]) => {
  const { area } = await params;
  return AREAS.find((a) => a.slug === area) ?? notFound();
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  await connection();
  const a = await find(params);
  return siteMeta(a.href, a.meta.title, a.meta.description);
}

export default async function KlinikMuArea({ params }: Props) {
  await connection();
  const a = await find(params);
  const { Page, end, text } = PAGES[a.slug] ?? notFound();
  return (
    <SiteShell active={a.href} identity={await siteIdentity()} wide>
      <Ld data={crumbs(["Fitur", "/fitur"], [a.name, a.href])} />
      <Page />
      <Closing title={end} text={text} />
    </SiteShell>
  );
}
