// Golongan Produk (P17, rulebook 161): every active product with its group and what is missing, and the date from which incomplete products are not sold. The
// pharmacist fills it in; the owner reads it and may move the date. Below: who hands over cosmetics (P3B, P18).
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { COSMETIC_INJECTED } from "../../../../modules/inventory/cosmetic-number";
import { DataTable } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { jakartaToday } from "../../keuangan/period";
import { muted, NotOkState, Section, Two } from "../frame";
import { date } from "../labels";
import { loadGroups } from "./data";
import { CosmeticsForm, ProfileForm, RulesForm } from "./forms";
import { CLASS_LABEL, GROUP_LABEL, MISSING } from "./labels";

const TITLE = "Golongan Produk";
export const metadata: Metadata = { title: "Golongan Produk — Stok" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadGroups();
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/stok/golongan" />;
  const { rows, start, role, branches } = d.list;
  const here = role === "owner" ? undefined : branches[0];
  const open = rows.filter((r) => r.incomplete);
  const only = q.isi !== "semua" && open.length > 0;
  const shown = only ? open : rows;
  const head = role === "facility_head" && !!here && !here.pharmacist; // P18: this branch has no pharmacist
  const edit = role === "pharmacist" || head;
  const names = (r: (typeof rows)[number]) => role === "pharmacist" || (head && r.group !== "prescription" && r.group !== "otc" && r.group !== "compounded" && (r.class === null || r.class === "kosmetik"));
  const today = jakartaToday();
  const inThirtyDays = jakartaToday(new Date(Date.parse(today) + 30 * 86_400_000));
  const planned = start?.active ? start.starts_on : null;
  return (
    <ListPage as="section" title={TITLE} subtitle="Golongan menentukan produk mana yang perlu resep dan cek apa yang dilakukan saat penyerahan."
      filters={open.length > 0 ? [{ label: `Belum lengkap (${open.length})`, href: "/stok/golongan", active: only }, { label: `Semua (${rows.length})`, href: "/stok/golongan?isi=semua", active: !only }] : undefined}
      actionSlot={role === "facility_head" ? undefined : <RulesForm ctx={d.ctx} today={today} suggested={inThirtyDays} current={planned} canEnd={role === "owner"} />}
      state={rows.length === 0 ? { kind: "empty", message: "Belum ada produk di Master Item." } : { kind: "rows" }}>
      <Section id="daftar" title={planned ? (planned <= today ? `Aturan berlaku sejak ${date(planned)}` : `Aturan mulai ${date(planned)}`) : "Aturan belum diaktifkan"}
        description={planned ? "Produk yang belum lengkap tidak dapat dijual atau diserahkan sejak tanggal itu." : "Produk yang belum lengkap masih dapat dijual sampai tanggal mulai ditetapkan. Obat keras tetap hanya dengan resep, sejak sekarang."}>
        {planned && planned > "2027-05-04" && <p role="status" className="m-0 text-sm font-medium text-warning">Tanggal ini lewat 4 Mei 2027, batas penyesuaian di Permenkes 5/2026 pasal 122. Pertimbangkan tanggal yang lebih awal.</p>}
        {open.length === 0 && <p role="status" className={muted}>Semua produk sudah lengkap.</p>}
        <DataTable caption={TITLE} rows={shown} rowKey={(r) => r.item_id} columns={[
          { id: "produk", label: "Produk", cell: (r) => <ItemCell name={r.name} code={r.code} href={role === "facility_head" ? undefined : `/stok/item/${r.item_id}`} /> },
          { id: "nomor", label: "Nomor izin edar", cell: (r) => (r.registration_no ? <Two a={r.registration_no} b={r.class ? CLASS_LABEL[r.class] : "Jenis tidak dikenal"} /> : role === "pharmacist" ? <Link href={`/stok/item/${r.item_id}`} aria-label={`Isi nomor izin edar ${r.name}`} className="font-medium text-primary no-underline hover:underline">Isi nomor</Link> : "Belum dicatat") },
          { id: "golongan", label: "Golongan", cell: (r) => (r.group ? GROUP_LABEL[r.group] : r.suggested ? `Usulan: ${GROUP_LABEL[r.suggested]}` : "Belum dipilih") },
          { id: "status", label: "Status", cell: (r) => (d.wrong.includes(r.item_id) ? <div className="grid min-w-0 justify-items-start gap-0.5"><StatusBadge tone="danger">Tidak boleh disuntikkan</StatusBadge><span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{COSMETIC_INJECTED}</span></div> : r.no_pack_number ? <StatusBadge tone="danger">Ditahan, kemasan tanpa nomor</StatusBadge> : r.incomplete ? <StatusBadge tone="warning">{MISSING[r.incomplete]}</StatusBadge> : <StatusBadge tone="success">Lengkap</StatusBadge>) },
          ...(edit ? [{ id: "aksi", label: "Aksi", numeric: true, cell: (r: (typeof rows)[number]) => (names(r) ? <ProfileForm ctx={d.ctx} p={r} head={head} /> : "Oleh apoteker") }] : []),
        ]} />
      </Section>
      <Section id="kosmetik" title="Kosmetik diserahkan front office" description="Kosmetik yang sudah dibayar boleh diserahkan tanpa apoteker, di halaman Serahkan Produk. Obat selalu diserahkan apoteker.">
        <DataTable caption="Kosmetik diserahkan front office" rows={branches} rowKey={(b) => b.id} columns={[
          { id: "cabang", label: "Cabang", cell: (b) => b.name },
          { id: "apoteker", label: "Apoteker", cell: (b) => (b.sipa ? "Ada, SIPA berlaku" : b.pharmacist ? <StatusBadge tone="warning">Ada, SIPA belum tercatat</StatusBadge> : "Tidak ada") },
          { id: "status", label: "Status", cell: (b) => <Two a={b.cosmetics ? "Aktif" : "Belum aktif"} b={b.at ? `${b.cosmetics ? "Diaktifkan" : "Dimatikan"} ${date(b.at)}${b.by ? `, ${b.by}` : ""}` : "Apoteker yang menyerahkan"} /> },
          ...(role === "owner" ? [] : [{ id: "aksi", label: "Aksi", numeric: true, cell: (b: (typeof branches)[number]) => (b.cosmetics || role === "pharmacist" || head ? <CosmeticsForm ctx={d.ctx} on={b.cosmetics} /> : "Oleh apoteker") }]),
        ]} />
      </Section>
    </ListPage>
  );
}

export default function GolonganPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} label="Memuat golongan produk" />}><Body {...props} /></Suspense>
    </main>
  );
}
