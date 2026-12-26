// Serahkan Produk (P3B, P18; 0328): the front office or the doctor hands over a paid cosmetic in one step, once the clinic's own pharmacist or responsible person
// switched it on (Golongan Produk). Medicines never come here: they stay with the pharmacist on Serahkan.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Link from "next/link";
import { Suspense } from "react";
import type { DataColumn } from "../../../../components/templates/data-table";
import { PersonCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../components/ui/announcer";
import { buttonVariants } from "../../../../components/ui/button";
import { BlockedState, LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import type { AllergyState, CosmeticList, CosmeticRow } from "../../../../modules/pharmacy/cosmetics";
import { activeZone } from "../../active-zone";
import { clockAt } from "../../branch-time";
import { Section } from "../../pemeriksaan/section";
import { NoBranch } from "../../ruang/no-branch";
import { amount } from "../../ruang/sisa/labels";
import { emptyShelf } from "../empty";
import { batchText, BLOCKER_LABEL } from "../labels";
import { loadCosmetics } from "./data";
import { CosmeticForm } from "./form";

const TITLE = "Serahkan Produk";
export const metadata: Metadata = { title: "Serahkan Produk" };
const ALLERGY: Record<AllergyState, string> = { recorded: "Ada catatan alergi", unknown: "Alergi belum jelas", none: "Tidak ada alergi tercatat", ask: "Tanyakan alergi" };
const who = (x: Pick<CosmeticRow, "patient">) => x.patient.mrn ?? (x.patient.patient_id ? "Tanpa No. RM" : "Tanpa nama pasien");
const qty = (x: Pick<CosmeticRow, "quantity" | "item">) => amount(Number(x.quantity), x.item.unit);

async function Body() {
  const d = await loadCosmetics();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "penyerahan produk", page: "/apotek/produk", role: d.role }} />;
  if (d.kind === "no-branch") return <NoBranch title={TITLE} />;
  const l = d.list;
  const tz = await activeZone();
  if (!l.active) return (
    <ListPage as="section" title={TITLE} subtitle="Kosmetik yang sudah dibayar, diserahkan di front office." state={{ kind: "rows" }}>
      <BlockedState reason="Penyerahan produk oleh front office belum diaktifkan di cabang ini" unblock={`${l.pharmacist ? "Apoteker" : "Penanggung jawab klinik"} mengaktifkannya di Golongan Produk. Sampai itu, apoteker yang menyerahkan`} />
    </ListPage>
  );
  // the doctor may hand over what the front office may not: a recorded or an unclear allergy
  const stop = (x: CosmeticRow) => (x.blocker ? BLOCKER_LABEL[x.blocker] : l.role !== "doctor" && (x.allergy === "recorded" || x.allergy === "unknown") ? "Apoteker atau dokter yang menyerahkan" : null);
  const status = (x: CosmeticRow) => {
    const s = stop(x);
    return s ? <StatusBadge tone="blocked">{s}</StatusBadge> : <StatusBadge tone={x.allergy === "none" ? "neutral" : "warning"}>{ALLERGY[x.allergy]}</StatusBadge>;
  };
  // what still waits for its bill or its payment: the front office does that itself, on the page of that visit or the open bills
  const pay = (x: CosmeticRow) => {
    const bill = x.blocker === "not_billed" || x.blocker === "partly_billed";
    return (
      <Link href={bill ? `/kasir/kunjungan/${x.patient.visit_id}` : "/kasir/terbuka"} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>
        {bill ? "Buat Tagihan" : "Buka Tagihan"}<span className="sr-only">{` ${x.patient.name}, ${x.item.name}`}</span>
      </Link>
    );
  };
  const next = (x: CosmeticRow) => (l.role === "fo_cashier" && x.blocker && ["not_billed", "partly_billed", "payment_unpaid"].includes(x.blocker) ? pay(x) : stop(x) ? null : <CosmeticForm ctx={d.ctx} dispensing={x.id} name={x.item.name} patient={x.patient.name} allergy={ALLERGY[x.allergy]} batches={x.batches ? batchText(x.batches, x.item.unit) : null} />);
  const base: [DataColumn<CosmeticRow>, ...DataColumn<CosmeticRow>[]] = [
    { id: "pasien", label: "Pasien", cell: (x) => <PersonCell name={x.patient.name} detail={who(x)} /> },
    { id: "barang", label: "Barang", cell: (x) => x.item.name },
    { id: "jumlah", label: "Jumlah", numeric: true, cell: qty },
  ];
  type Done = CosmeticList["handed_today"][number];
  const done: [DataColumn<Done>, ...DataColumn<Done>[]] = [
    { id: "pasien", label: "Pasien", cell: (x) => <PersonCell name={x.patient.name} detail={who(x)} /> },
    { id: "barang", label: "Barang", cell: (x) => x.item.name },
    { id: "jumlah", label: "Jumlah", numeric: true, cell: qty },
    { id: "oleh", label: "Diserahkan", cell: (x) => `${clockAt(x.at, tz)}${x.by ? `, ${x.by}` : ""}` },
  ];
  return (
    <Announcer>
      <ListPage as="section" title={TITLE} subtitle="Kosmetik diserahkan setelah dibayar. Obat diserahkan oleh apoteker."
        state={l.waiting.length + l.handed_today.length === 0 ? { ...emptyShelf("Belum ada produk yang menunggu diserahkan."), ...(l.role === "fo_cashier" ? { action: "Buka Kasir", actionHref: "/kasir" } : {}) } : { kind: "rows" }}>
        <Announcement />
        <Section id="menunggu" title="Menunggu diserahkan" description={l.waiting.length > 0 ? `${l.waiting.length} barang` : undefined}>
          {l.waiting.length === 0 ? <p role="status" className="m-0 text-sm text-muted-foreground">Tidak ada yang menunggu.</p> : (
            <TableOrRows label="Menunggu diserahkan" rows={l.waiting} rowKey={(x) => x.id}
              columns={[...base, { id: "status", label: "Status", cell: status }, { id: "aksi", label: "Aksi", numeric: true, cell: next }]}
              row={(x) => <WorkRow key={x.id} person name={x.patient.name} badge={status(x)} detail={`${x.item.name} · ${qty(x)} · ${who(x)}`} next={next(x)} />} />
          )}
        </Section>
        {l.handed_today.length > 0 && (
          <Section id="hari-ini" title="Diserahkan hari ini" description={`${l.handed_today.length} barang`}>
            <TableOrRows label="Diserahkan hari ini" rows={l.handed_today} rowKey={(x) => x.id} columns={done}
              row={(x) => <WorkRow key={x.id} person name={x.patient.name} detail={`${x.item.name} · ${qty(x)} · ${clockAt(x.at, tz)}${x.by ? `, ${x.by}` : ""}`} />} />
          </Section>
        )}
      </ListPage>
    </Announcer>
  );
}

export default function SerahkanProdukPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={4} /></>}><Body /></Suspense>
      <WorklistRefresh />
    </main>
  );
}
