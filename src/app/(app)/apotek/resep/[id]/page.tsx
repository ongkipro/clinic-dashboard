// One medicine of a prescription that still runs (P17): what the doctor allowed, what was handed over, and the request for the next pick-up.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { DetailPage, ListPage, PageTitle } from "../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import { NoBranch } from "../../../ruang/no-branch";
import { amount, when } from "../../../ruang/sisa/labels";
import { AllergyPanel } from "../../allergy";
import { date } from "../../labels";
import { loadPickup } from "../../rx-data";
import { CancelPickupForm, PickupForm } from "../../rx-forms";
import { PICKUP_BLOCKER, roundText } from "../../rx-model";

const TITLE = "Resep Berlanjut";
export const metadata: Metadata = { title: "Resep Berlanjut" };
const BACK = { label: TITLE, href: "/apotek/resep" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const r = await loadPickup((await params).id);
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "resep berlanjut", page: "/apotek/resep", role: r.role }} />;
  if (r.kind === "no-branch") return <NoBranch title={TITLE} />;
  if (r.kind === "not-found") notFound();
  const x = r.x;
  const qty = (n: number) => amount(Number(n), x.item.unit);
  const waiting = x.pickup?.state === "waiting" ? x.pickup : null;
  const stop = x.blocker && !waiting ? PICKUP_BLOCKER[x.blocker] : null;
  return (
    <DetailPage as="section" avatar title={x.patient.name} subtitle={`${x.item.name}${x.patient.mrn ? ` · ${x.patient.mrn}` : ""}`} back={BACK}
      status={stop ? { tone: "locked", label: stop.label } : waiting ? { tone: "warning", label: "Menunggu kasir" } : x.held ? { tone: "warning", label: "Pernah dihentikan apoteker" } : { tone: "success", label: "Boleh diambil" }}
      facts={[["Aturan pakai", x.signa], ["Dokter", x.prescriber ?? "Tidak tercatat"], ["Ditandatangani", date(x.signed_at)], ["Berlaku sampai", date(x.valid_until)],
        ["Sekali ambil", `${qty(x.quantity)}${x.supply_days ? `, cukup ${x.supply_days} hari` : ""}`], ["Boleh ditebus ulang", x.repeats > 0 ? `${x.repeats} kali` : "Tidak"]]}
      sections={[
        { id: "ambil", label: roundText(x), content: (
          <div className="grid min-w-0 gap-4">
            {x.held && <BlockedState reason={`Dihentikan apoteker ${when(x.held.at)}: ${x.held.reason}`} unblock="Pastikan sebabnya sudah selesai sebelum memberikan obat ini" />}
            {stop ? <BlockedState reason={stop.label} unblock={stop.next} />
              : waiting ? <>
                <p className="m-0 text-sm [overflow-wrap:anywhere]">{`${qty(waiting.quantity)} diminta ${when(waiting.requested_at)}. Kasir membuat tagihannya di Jual Cepat. Setelah dibayar, siapkan seperti obat lain.`}</p>
                <CancelPickupForm ctx={r.ctx} pickup={waiting.id} name={x.item.name} />
              </>
              : <PickupForm ctx={r.ctx} item={x.item_id} left={Number(x.left)} unit={x.item.unit} early={x.early ? date(x.normal_from!) : null} />}
          </div>
        ) },
        { id: "alergi", label: "Alergi", side: true, bare: true, content: <AllergyPanel item={x.item.name} cautions={x.cautions} open history={x.allergy_history} /> },
      ]}
      timeline={x.history.map((h) => ({ at: h.handed_at, label: `Diserahkan ${qty(h.quantity)}`, detail: [h.supply_days && `Cukup ${h.supply_days} hari`, h.by].filter(Boolean).join(" · ") || undefined }))} />
  );
}

export default function ResepBerlanjutDetail(props: { params: Promise<{ id: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} back={BACK} /><LoadingList rows={4} /></>}><Body {...props} /></Suspense>
    </main>
  );
}
