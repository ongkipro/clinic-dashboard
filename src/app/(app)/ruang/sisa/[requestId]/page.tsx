// One material request after the treatment (PR-16, PR-17; PLAN rank 25): the ledger per material (issued = used + returned + discarded + waiting
// + left + gone), the form that returns or discards what is left, and what was already done. Nothing moves stock here but the commands of 0079.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { Button } from "../../../../../components/ui/button";
import { LoadingList } from "../../../../../components/ui/states";
import { bulkUsed, leftOf, lineSums } from "../../../../../modules/inventory/materials/leftovers";
import { CLINICAL_CARD, Section } from "../../../pemeriksaan/section";
import { CLINICAL_CONTROL } from "../../labels";
import { NoBranch } from "../../no-branch";
import { loadLeftover } from "../data";
import { LeftoverForm } from "../forms";
import { amount, moveLabel, when } from "../labels";

export const metadata: Metadata = { title: "Sisa Bahan — Clinic Dashboard" };
const TITLE = "Sisa Bahan";
const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";

async function Body({ params }: { params: Promise<{ requestId: string }> }) {
  const d = await loadLeftover((await params).requestId);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "sisa bahan", page: "/ruang/sisa", role: d.role }} />;
  if (d.kind === "no-branch") return <NoBranch title={TITLE} />;
  if (d.kind === "not-found") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Permintaan bahan ini tidak ditemukan di cabang ini.", action: "Lihat Sisa Bahan", actionHref: "/ruang/sisa" }} />;
  const r = d.r;
  const item = new Map(r.lines.map((l) => [l.item_id, l]));
  const open = r.ready && r.state === "issued"
    ? r.lines.filter((l) => leftOf(r, l.id) > 0).map((l) => ({
        item: l.item_id, name: l.name, unit: l.unit, left: leftOf(r, l.id), vial: r.vial_sizes[l.item_id] ?? null,
        batches: l.batches.map((b) => ({ id: b.batch_id, no: b.batch_no, expiry: b.expiry, free: leftOf(r, l.id, b.batch_id) })).filter((b) => b.free > 0),
      }))
    : [];
  return (
    <>
      <PageTitle avatar title={r.patient_name} back={{ label: TITLE, href: "/ruang/sisa" }} subtitle={`${TITLE} · ${r.patient_mrn} · ${r.room_depot} · dikeluarkan ${when(r.issued_at ?? r.requested_at)}`} />
      <div className={`grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 ${r.moves.length > 0 ? "@t3/page:grid-cols-[minmax(0,1fr)_22em] @t5/page:grid-cols-[minmax(0,1fr)_26em]" : ""}`}>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Section id="catatan" title="Catatan bahan" className="@container">
        <ul className="m-0 grid min-w-0 list-none gap-0 p-0">
          {r.lines.filter((l) => l.batches.length > 0).map((l) => {
            const s = lineSums(r, l);
            const cells: [string, number][] = [["Dikeluarkan", s.issued], ["Dipakai", s.used], ["Kembali ke stok", s.returned], ["Dibuang", s.discarded], ["Menunggu apoteker", s.pending], ["Sisa", s.left]];
            return (
              <li key={l.id} className="grid min-w-0 gap-2 border-t border-border py-3 first:border-t-0 first:pt-0 last:pb-0">
                <h3 className="m-0 text-sm font-semibold [overflow-wrap:anywhere]">{l.name}</h3>
                <dl className="m-0 grid min-w-0 grid-cols-2 gap-x-4 gap-y-2 @min-[32em]:grid-cols-3 @min-[56em]:grid-cols-6">
                  {cells.map(([k, n]) => (
                    <div key={k} className="grid min-w-0 content-start">
                      <dt className="text-xs text-muted-foreground">{k}</dt>
                      <dd className={`m-0 text-sm tabular-nums [overflow-wrap:anywhere] ${k === "Sisa" && n > 0 ? "font-semibold" : ""}`}>{amount(n, l.unit)}</dd>
                    </div>
                  ))}
                </dl>
                {s.gone > 0 && <p className={muted}>{`${amount(s.gone, l.unit)} sudah tidak ada di ruang atau sedang menunggu persetujuan untuk dibuang: dibuang apoteker, dipindahkan, atau dikoreksi saat hitung stok. Tidak perlu dicatat lagi.`}</p>}
                {bulkUsed(l) && <p className={muted}>Kemasan ini tetap dipakai di ruang. Sisanya dihitung saat hitung stok ruang.</p>}
              </li>
            );
          })}
        </ul>
        {r.ready && !r.consumed_at && <p className={muted}>Pemakaian bahan ini tidak pernah dicatat, jadi semua yang dikeluarkan dianggap tersisa.</p>}
      </Section>
      {r.state === "open" || r.state === "cancelled" ? <p role="status" className={`${CLINICAL_CARD} m-0 text-sm text-muted-foreground`}>{r.state === "open" ? "Apoteker belum mengeluarkan bahan ini." : "Permintaan bahan ini dibatalkan."}</p>
        : !r.ready ? (
          <div role="status" className={`${CLINICAL_CARD} grid min-w-0 gap-2`}>
            <p className="m-0 text-sm">Bahan ini masih untuk tindakan. Sisa dicatat setelah hasil tindakan disimpan.</p>
            <Button asChild variant="outline" className={`${CLINICAL_CONTROL} justify-self-start`}><Link href={`/ruang/${r.visit_id}`} className="no-underline">Buka Tindakan</Link></Button>
          </div>
        ) : (
          <LeftoverForm ctx={d.ctx} request={r.id} lines={open}
            done={open.length > 0 ? null : r.state === "reconciled" ? "Semua bahan sudah tercatat. Tidak ada sisa." : r.returns.some((x) => x.state === "pending") ? "Semua sisa sudah dicatat. Pengembalian menunggu apoteker." : "Tidak ada sisa di ruang yang perlu dicatat."} />
        )}
      </div>
      {r.moves.length > 0 && (
        <Section id="riwayat" title="Yang sudah dicatat">
          <ul className="m-0 grid min-w-0 list-none gap-0 p-0">
            {r.moves.map((m) => (
              <li key={m.id} className="grid min-w-0 gap-0.5 border-t border-border py-2.5 first:border-t-0 first:pt-0 last:pb-0">
                <p className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{moveLabel(m)}</p>
                <p className="m-0 text-sm [overflow-wrap:anywhere]">{m.lines.map((l) => `${item.get(l.item_id)?.name ?? "Bahan"} ${amount(l.quantity, item.get(l.item_id)?.unit ?? "")} (batch ${l.batch_no})`).join(", ")}</p>
                <p className={muted}>{[m.reason, m.by, when(m.at)].filter(Boolean).join(" · ")}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}
      </div>
    </>
  );
}

export default function SisaDetailPage({ params }: { params: Promise<{ requestId: string }> }) {
  return (
    <main className="@container grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @t5/page:[&:has(#catatan):not(:has(#riwayat))]:max-w-[80em] @t6/page:max-w-[calc(106em+16px)]">
      <Suspense fallback={<><PageTitle title={TITLE} back={{ label: TITLE, href: "/ruang/sisa" }} /><LoadingList rows={4} /></>}><Body params={params} /></Suspense>
    </main>
  );
}
