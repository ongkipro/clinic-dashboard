// Siapkan (UX-10, 19:134; T-065): today's preparation list at the active branch, from confirmed selections (PR-18):
// per patient the selected treatments' materials (recipe map × quantity, FEFO issue into the room depot) and the
// products to dispense (FEFO batch suggestion); draft prescriptions as blocked rows ("Resep belum ditandatangani").
// Pharmacist only; blocked rows stay listed with their blocker. Open material requests (Ruang "Bahan Tambahan" included)
// are listed first with Keluarkan (HYG-AUDIT-22).
import { cn } from "cn";
import { PackageCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PersonCell } from "../../../../components/templates/person";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../components/ui/announcer";
import { Button } from "../../../../components/ui/button";
import { BlockedState, LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import type { DispensingRow, PatientRef, TreatmentPrep } from "../../../../modules/pharmacy/pharmacy";
import { PART, Section } from "../../pemeriksaan/section";
import { NoBranch } from "../../ruang/no-branch";
import { amount } from "../../ruang/sisa/labels";
import { loadPrep } from "../data";
import { emptyShelf } from "../empty";
import { IssuedToday } from "../issued";
import { IssueRequestForm, MapForm, PrepareForm, PrepareMaterialsForm } from "../forms";
import { batchText, BLOCKER_LABEL, blockerTone } from "../labels";

export const metadata: Metadata = { title: "Siapkan" };

// One thing to prepare: what it is at the left, where it comes from and its button at the right (under it on a phone).
const PREP = `${PART} gap-x-8 gap-y-2 @min-[52em]:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]`;
const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const time = (iso: string) => new Intl.DateTimeFormat("id-ID", { timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(iso));

const REQUEST_STATE: Record<string, string> = { open: "Menunggu dikeluarkan", issued: "Sudah dikeluarkan", reconciled: "Sudah dikeluarkan", cancelled: "Permintaan dibatalkan" };

type Patient = PatientRef & { came: boolean; treatments: TreatmentPrep[]; products: DispensingRow[]; unsigned: number };
// What can be prepared now stands first, what waits for the cashier or the doctor under it.
const ready = (x: DispensingRow) => x.blocker === null || x.blocker === "stock_unavailable" || x.blocker === "not_compounded";
const work = (p: Patient) => p.products.some(ready) || p.treatments.some((t) => !t.request && (!t.blocker || t.blocker === "recipe_unmapped"));

async function Body() {
  const d = await loadPrep();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Siapkan" state={{ kind: "permission", object: "apotek", page: "/apotek/siapkan", role: d.role }} />;
  if (d.kind === "no-branch") return <NoBranch title="Siapkan" />;
  const l = d.list;
  // One card per patient: a repeat, a rest or a counter bill of the same patient stands with the visit of today.
  const byPatient = new Map<string, Patient>();
  const byVisit = new Map<string, Patient>();
  const at = (p: PatientRef, came = true) => {
    const x = byPatient.get(p.patient_id ?? p.visit_id) ?? { ...p, came: false, treatments: [], products: [], unsigned: 0 };
    if (came && !x.came) Object.assign(x, { came, checked_in_at: p.checked_in_at });
    byPatient.set(p.patient_id ?? p.visit_id, x);
    byVisit.set(p.visit_id, x);
    return x;
  };
  // a treatment without a recipe has nothing to prepare: it is named in one line under the cards
  const bare = l.treatments.filter((t) => t.blocker === "no_recipe" && !t.request);
  for (const t of l.treatments) if (!bare.includes(t)) at(t.patient).treatments.push(t);
  for (const p of [...l.products].sort((a, b) => Number(ready(b)) - Number(ready(a)))) at(p.patient, p.has_visit ?? p.source !== "counter").products.push(p);
  for (const u of l.unsigned) at(u.patient).unsigned += u.items;
  const rows = [...byPatient.values()].sort((a, b) => Number(work(b)) - Number(work(a)) || a.checked_in_at.localeCompare(b.checked_in_at));
  // A request made on Siapkan (Siapkan Bahan) belongs to its selection: it is issued, never cancelled (the selection could
  // not be prepared again); only a room request may be cancelled here.
  const fromSelection = new Set(l.treatments.flatMap((t) => (t.request ? [t.request.id] : [])));
  const requests = d.requests;
  return (
    // a prepared or issued row leaves the list, so its answer is said under the title
    <Announcer>
    <ListPage as="section" title="Siapkan" subtitle="Bahan tindakan dan obat yang perlu disiapkan hari ini." toolbar={<Announcement />} secondary={[{ label: "Buka Serahkan", href: "/apotek/serahkan", icon: <PackageCheck aria-hidden="true" /> }]}
      state={rows.length === 0 && bare.length === 0 && requests.length === 0 && d.issued.length === 0 ? emptyShelf(`Belum ada yang perlu disiapkan di ${l.branch_name}.`) : { kind: "rows" }}>
      {rows.length === 0 && requests.length === 0 && <p role="status" className="m-0 text-sm text-muted-foreground">Semua sudah disiapkan.</p>}
      {requests.length > 0 && (
        <Section id="permintaan-bahan" title="Permintaan bahan" className="@container" description="Bahan diminta ruang tindakan dan belum dikeluarkan. Simpan Hasil di ruang menunggu sampai bahan dikeluarkan atau permintaan dibatalkan.">
          <ul aria-label="Permintaan bahan terbuka" className="m-0 grid min-w-0 list-none gap-3 p-0">
            {requests.map((r) => {
              const label = r.lines.map((x) => `${x.name} ${amount(Number(x.requested), x.unit)}`).join(", ");
              const who = byVisit.get(r.visit_id)?.name;
              return (
                <li key={r.id} className={PREP}>
                  <div className="grid min-w-0 content-start gap-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <h3 className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{label}</h3>
                    <StatusBadge tone="warning">Menunggu dikeluarkan</StatusBadge>
                  </div>
                  <p className={muted}>{[who, `Ke ${r.room_depot}`, r.requested_by_name ? `diminta ${r.requested_by_name}` : null, time(r.requested_at)].filter(Boolean).join(" · ")}</p>
                  </div>
                  <IssueRequestForm ctx={d.ctx} request={r.id} label={label} depots={l.depots} cancellable={!fromSelection.has(r.id) && r.requested_as !== "pharmacist"} />
                </li>
              );
            })}
          </ul>
        </Section>
      )}
      {(rows.length > 0 || bare.length > 0) && <Section id="pasien-hari-ini" title="Pasien hari ini" description={`Bahan atau obat untuk ${rows.length} pasien`}>
      {/* From t5 two patients beside each other, each in its own box and the two of a row equally high, an odd last one over the row; a button never stands a screen away from its item. */}
      {rows.length > 0 && <ul aria-label="Pasien" className={cn("m-0 grid min-w-0 list-none divide-y divide-border rounded-[var(--radius-group)] border border-border p-0", rows.length > 1 && "@t5/page:grid-cols-2 @t5/page:[&>:last-child:nth-child(odd)]:col-span-full @t5/page:gap-4 @t5/page:divide-y-0 @t5/page:border-0")}>
        {rows.map((p) => (
          <li key={p.patient_id ?? p.visit_id} className={cn("@container grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4 p-[16px]", rows.length > 1 && "@t5/page:rounded-[var(--radius-group)] @t5/page:border @t5/page:border-border")}>
            <h3 className="m-0">
              <PersonCell name={p.name} detail={p.came ? [p.mrn, `datang ${time(p.checked_in_at)}`].filter(Boolean).join(" · ") : [p.mrn, "Penjualan langsung atau ulangan resep"].filter(Boolean).join(" · ")} />
            </h3>
            {p.unsigned > 0 && <BlockedState reason={`${BLOCKER_LABEL.prescription_unsigned} (${p.unsigned} obat)`} unblock="Dokter menandatangani resep di Pemeriksaan" />}
            {p.treatments.map((t) => (
              <section key={t.selection_item_id} aria-label={`Bahan ${t.name}`} className={PREP}>
                <div className="grid min-w-0 content-start gap-1">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <h4 className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{`${t.name}${Number(t.quantity) !== 1 ? ` × ${Number(t.quantity)}` : ""}`}</h4>
                  {t.request ? <StatusBadge tone={t.request.state === "open" ? "warning" : "neutral"}>{REQUEST_STATE[t.request.state] ?? "Menunggu dikeluarkan"}</StatusBadge>
                    : t.blocker ? <StatusBadge tone={blockerTone(t.blocker)}>Belum dapat disiapkan</StatusBadge> : <StatusBadge tone="neutral">Siap disiapkan</StatusBadge>}
                </div>
                {/* Audit V-R1 P2: the reason sits under the badge. */}
                {t.blocker && <p className={muted}>{BLOCKER_LABEL[t.blocker]}</p>}
                {t.blocker === "room_depot_missing" && <p className={muted}>Bahan dikeluarkan dari gudang ke depot ruang. Tambah dulu depot dengan jenis Ruang Tindakan.</p>}
                {t.lines.length > 0 && (
                  <ul className="m-0 grid min-w-0 list-disc gap-1 pl-5 text-sm">
                    {t.lines.map((x) => (
                      <li key={x.row_index} className="[overflow-wrap:anywhere]">
                        {x.item ? `${x.item.name}: ${amount(Number(x.quantity), x.item.unit)}` : `${x.material} (${amount(Number(x.recipe_qty), x.recipe_unit)}), belum dihubungkan ke stok`}
                      </li>
                    ))}
                  </ul>
                )}
                {t.room_depot && t.lines.length > 0 && <p className={muted}>{`Ke ${t.room_depot.name}`}</p>}
                {t.request?.state === "open" && <p className={muted}>Bahan ini sudah diminta. Keluarkan di bagian Permintaan bahan di atas.</p>}
                </div>
                <div className="grid min-w-0 content-start gap-2 empty:hidden">
                {!t.request && t.blocker === "recipe_unmapped" && t.lines.filter((x) => !x.item).map((x) => (
                  <MapForm key={x.row_index} ctx={d.ctx} version={t.catalog_version_id} row={x.row_index} material={x.material} recipe={{ qty: Number(x.recipe_qty), unit: x.recipe_unit }} items={l.stock_items} />
                ))}
                {t.blocker === "room_depot_missing" && <Button asChild variant="outline" className="justify-self-start"><Link href="/stok/depot">Buka Gudang &amp; Depot</Link></Button>}
                {!t.request && !t.blocker && <PrepareMaterialsForm ctx={d.ctx} item={t.selection_item_id} name={t.name} depots={l.depots} />}
                </div>
              </section>
            ))}
            {p.products.map((x) => (
              <section key={x.id} aria-label={`Produk ${x.item.name}`} className={PREP}>
                <div className="grid min-w-0 content-start gap-1">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <h4 className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{`${x.item.name} · ${amount(Number(x.quantity), x.item.unit)}`}</h4>
                  {x.source === "prescription" && <StatusBadge tone="neutral">Resep</StatusBadge>}
                  {x.external_use && <StatusBadge tone="warning">Obat luar</StatusBadge>}
                  {x.blocker && <StatusBadge tone={blockerTone(x.blocker)}>{BLOCKER_LABEL[x.blocker]}</StatusBadge>}
                </div>
                {x.suggestion && <p className={muted}>{`Batch disarankan (kedaluwarsa terdekat): ${batchText(x.suggestion, x.item.unit)}`}</p>}
                <Button asChild variant="ghost" size="sm" className="-ml-2.5 justify-self-start"><Link href={`/apotek/serahkan/${x.id}`} prefetch={false} aria-label={`Lihat rincian ${x.item.name}, ${p.name}`} className="no-underline">Lihat rincian</Link></Button>
                </div>
                {x.blocker === "not_compounded" && <Button asChild variant="secondary" className="justify-self-start"><Link href={`/apotek/serahkan/${x.id}/racik`} prefetch={false} className="no-underline">Buat Racikan</Link></Button>}
                {(x.blocker === null || x.blocker === "stock_unavailable") && <PrepareForm ctx={d.ctx} dispensing={x.id} name={x.item.name} depots={l.depots} depot={x.depot?.id ?? null} />}
              </section>
            ))}
          </li>
        ))}
      </ul>}
      {bare.length > 0 && (
        <Section id="tanpa-bahan" title="Tindakan tanpa daftar bahan" className="@container" description="Tidak ada bahan yang disiapkan. Bila sebenarnya perlu, minta Admin Pusat menambah daftar bahannya di Master Layanan.">
          <ul className="m-0 grid min-w-0 list-none grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-2 p-0 text-sm @min-[40em]:grid-cols-2 @min-[80em]:grid-cols-4">
            {bare.map((t) => <li key={t.selection_item_id} className="grid min-w-0 gap-0.5"><span className="[overflow-wrap:anywhere]">{t.name}</span><span className={muted}>{t.patient.name}</span></li>)}
          </ul>
        </Section>
      )}
      </Section>}
    </ListPage>
    <IssuedToday rows={d.issued} />
    </Announcer>
  );
}

export default function SiapkanPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title="Siapkan" /><LoadingList rows={4} /></>}>
        <Body />
      </Suspense>
      <WorklistRefresh />
    </main>
  );
}
