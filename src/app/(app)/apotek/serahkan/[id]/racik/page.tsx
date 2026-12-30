// Buat Racikan (P17, rulebook 162): the preparation record of one compounded medicine, for the paid prescription of one patient. Ingredients leave stock, the medicine
// is handed over with its own label within the days shown. Pharmacist only.
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DetailPage, ListPage, PageTitle } from "../../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../../components/ui/states";
import { buttonVariants } from "../../../../../../components/ui/button";
import { activeZone } from "../../../../active-zone";
import { NoBranch } from "../../../../ruang/no-branch";
import { amount } from "../../../../ruang/sisa/labels";
import { AllergyPanel } from "../../../allergy";
import { Compounded } from "../../../compounded";
import { BLOCKER_LABEL, date } from "../../../labels";
import { loadCompounding } from "../../../rx-data";
import { MadeForm } from "../../../made-form";
import { CompoundForm } from "../../../rx-forms";

const TITLE = "Buat Racikan";
export const metadata: Metadata = { title: "Buat Racikan" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await loadCompounding(id);
  const back = { label: "Rincian Penyerahan", href: `/apotek/serahkan/${id}` };
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "racikan", page: "/apotek/serahkan", role: r.role }} />;
  if (r.kind === "no-branch") return <NoBranch title={TITLE} />;
  if (r.kind === "not-found") return <ListPage as="section" title={TITLE} back={{ label: "Serahkan", href: "/apotek/serahkan" }} state={{ kind: "empty", message: "Obat ini tidak perlu diracik, atau tidak ada di cabang ini.", action: "Buka Serahkan", actionHref: "/apotek/serahkan" }} />;
  const { d, o } = r;
  const tz = await activeZone();
  const making = !d.compounding && d.blocker === "not_compounded";
  return (
    <DetailPage as="section" title={TITLE} subtitle={`${d.item.name}, ${amount(Number(d.quantity), d.item.unit)}, untuk ${d.patient.name}`} back={back}
      facts={[["Aturan pakai", d.prescription?.signa ?? "Tidak tercatat"], ["Dokter", d.prescription?.prescriber ?? "Tidak tercatat"], ["Lama pakai", d.supply_days ? `${d.supply_days} hari` : "Belum diisi"], ["Diserahkan paling lama", `${o.wait_days} hari setelah dibuat`]]}
      sections={[{ id: "racikan", label: d.compounding ? "Catatan racikan" : "Catat pembuatan", content: d.compounding ? (
          <div className="grid min-w-0 gap-4">
            {(d.state === "queued" || d.state === "prepared") && (
              <div className="flex min-w-0 flex-wrap items-center gap-3">
                <p role="status" className="m-0 text-sm [overflow-wrap:anywhere]">{d.state === "queued" ? "Racikan sudah dibuat. Berikutnya: siapkan obatnya dan cetak etiketnya." : "Racikan sudah dibuat dan siap diserahkan."}</p>
                <Link href={`/apotek/serahkan/${id}`} className={cn(buttonVariants({ variant: "default" }), "no-underline")}>{d.state === "queued" ? "Siapkan Obat" : "Serahkan"}</Link>
              </div>
            )}
            <Compounded tz={tz} c={d.compounding} unit={d.item.unit} />
          </div>
        )
        : d.blocker !== "not_compounded" ? <BlockedState reason={d.blocker ? BLOCKER_LABEL[d.blocker] : "Racikan ini tidak perlu dibuat sekarang"} unblock="Racikan dibuat setelah resep ditandatangani dan tagihannya dibayar" />
        : <div className="grid min-w-0 gap-4">
          {/* GF-10: what was made ahead comes first, so nothing is made twice */}
          {o.made.length > 0 && <MadeForm ctx={r.ctx} dispensing={d.id} allergies={d.cautions.map((c) => c.value)} made={o.made.map((m) => ({ value: m.batch_id, ingredients: m.ingredients, label: `Batch ${m.batch_no}, ${m.depot}, sisa ${amount(Number(m.held), d.item.unit)}, pakai sebelum ${date(m.use_by)}` }))} />}
          <CompoundForm ctx={r.ctx} allergies={d.cautions.map((c) => c.value)} dispensing={d.id} today={o.today} days={o.supply_days} forms={o.forms} batches={o.batches.map((b) => ({ value: `${b.batch_id}:${b.depot_id}`, label: `${b.item.name}, batch ${b.batch_no}, ${b.depot} (${amount(Number(b.held), b.item.unit)}, kedaluwarsa ${date(b.expiry)})` }))} /></div> }]}>
      {making && <AllergyPanel item={d.item.name} cautions={d.cautions} open history={d.allergy_history} />}
    </DetailPage>
  );
}

export default function RacikPage(props: { params: Promise<{ id: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={4} /></>}><Body {...props} /></Suspense>
    </main>
  );
}
