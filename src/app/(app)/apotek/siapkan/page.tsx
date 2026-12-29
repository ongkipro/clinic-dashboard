// Siapkan (UX-10, 19:134; T-065): today's preparation list at the active branch, from confirmed selections (PR-18):
// per patient the selected treatments' materials (recipe map × quantity, FEFO issue into the room depot) and the
// products to dispense (FEFO batch suggestion); draft prescriptions as blocked rows ("Resep belum ditandatangani").
// Pharmacist only; blocked rows stay listed with their blocker. Open material requests (Ruang "Bahan Tambahan" included)
// are listed first with Keluarkan (HYG-AUDIT-22).
import { cn } from "cn";
import { FileText, PackageCheck, Printer } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { RowMenu } from "../../../../components/templates/rows";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../components/ui/announcer";
import { Button } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { BlockedState, LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import type { DispensingRow, PatientRef, TreatmentPrep } from "../../../../modules/pharmacy/pharmacy";
import { activeZone } from "../../active-zone";
import { clockAt, dayAt, todayAt } from "../../branch-time";
import { PART, Section } from "../../pemeriksaan/section";
import { NoBranch } from "../../ruang/no-branch";
import { amount } from "../../ruang/sisa/labels";
import { loadPrep } from "../data";
import { emptyShelf } from "../empty";
import { IssuedToday } from "../issued";
import { IssueRefillForm } from "../../ruang/stok/forms";
import { IssueRequestForm, MapForm, PrepareForm, PrepareMaterialsForm } from "../forms";
import { batchLine, BLOCKER_LABEL, blockerTone, originLabel } from "../labels";
import { WhoCell } from "../who";
import { BACKUP_LIST } from "../../daftar-cadangan/link";

export const metadata: Metadata = { title: "Siapkan" };

// One thing to prepare: what it is at the left, where it comes from and its button at the right (under it on a phone).
const PREP = `${PART} gap-x-8 gap-y-2 @min-[52em]:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]`;
const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const REQUEST_STATE: Record<string, string> = { open: "Menunggu dikeluarkan", issued: "Sudah dikeluarkan", reconciled: "Sudah dikeluarkan", cancelled: "Permintaan dibatalkan" };

// What was not finished yesterday stays on the list: then the day is said, not an hour that reads as today.
const arrived = (iso: string, now: string, tz: string) => (todayAt(tz, new Date(iso)) === todayAt(tz, new Date(now)) ? `datang ${clockAt(iso, tz)}` : `datang ${dayAt(iso, tz)}`);
type Patient = PatientRef & { came: boolean; treatments: TreatmentPrep[]; products: DispensingRow[]; /** the medicines the doctor has not signed: their names, and how many have none this reader may see */ unsigned: { names: string[]; more: number } };
const unsignedText = ({ names, more }: Patient["unsigned"]) => (names.length === 0 ? `${more} obat` : [...names, ...(more > 0 ? [`${more} obat lain`] : [])].join(", "));
// What can be prepared now stands first, what waits for the cashier or the doctor under it.
const ready = (x: DispensingRow) => x.blocker === null || x.blocker === "stock_unavailable" || x.blocker === "not_compounded";
const work = (p: Patient) => p.products.some((x) => ready(x) && x.blocker !== "stock_unavailable") || p.treatments.some((t) => !t.request && (!t.blocker || t.blocker === "recipe_unmapped"));

async function Body() {
  const d = await loadPrep();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Siapkan" state={{ kind: "permission", object: "apotek", page: "/apotek/siapkan", role: d.role }} />;
  if (d.kind === "no-branch") return <NoBranch title="Siapkan" />;
  const l = d.list;
  const tz = await activeZone();
  // One card per patient: a repeat, a rest or a counter bill of the same patient stands with the visit of today.
  const byPatient = new Map<string, Patient>();
  const byVisit = new Map<string, Patient>();
  const at = (p: PatientRef, came = true) => {
    const x = byPatient.get(p.patient_id ?? p.visit_id) ?? { ...p, came: false, treatments: [], products: [], unsigned: { names: [], more: 0 } };
    if (came && !x.came) Object.assign(x, { came, checked_in_at: p.checked_in_at });
    byPatient.set(p.patient_id ?? p.visit_id, x);
    byVisit.set(p.visit_id, x);
    return x;
  };
  // a treatment without a recipe has nothing to prepare: it is named in one line under the cards
  const bare = l.treatments.filter((t) => t.blocker === "no_recipe" && !t.request);
  const bareBy = Map.groupBy(bare, (t) => t.name);
  for (const t of l.treatments) if (!bare.includes(t)) at(t.patient).treatments.push(t);
  for (const p of [...l.products].sort((a, b) => Number(ready(b)) - Number(ready(a)))) at(p.patient, p.has_visit ?? p.source !== "counter").products.push(p);
  for (const u of l.unsigned) {
    const names = d.unsigned[u.prescription_id] ?? [], x = at(u.patient).unsigned;
    x.names.push(...names);
    x.more += Math.max(0, u.items - names.length);
  }
  const all = [...byPatient.values()].sort((a, b) => Number(work(b)) - Number(work(a)) || a.checked_in_at.localeCompare(b.checked_in_at));
  // Who came on an earlier day and whose visit is still open stands in a group of its own below the patients of today (AU-goods-7).
  const today = todayAt(tz, new Date(l.now));
  const earlier = all.filter((p) => p.came && todayAt(tz, new Date(p.checked_in_at)) !== today);
  const rows = all.filter((p) => !earlier.includes(p));
  // A request made on Siapkan (Siapkan Bahan) belongs to its selection: it is issued, never cancelled (the selection could
  // not be prepared again); only a room request may be cancelled here.
  const fromSelection = new Set(l.treatments.flatMap((t) => (t.request ? [t.request.id] : [])));
  const requests = d.requests;
  // What is work for now, and under it who waits for stock, the cashier or the doctor.
  const now = rows.filter(work), waits = rows.filter((p) => !work(p));
  const patients = (list: Patient[], label: string) => (
      <ul aria-label={label} className={cn("m-0 grid min-w-0 list-none divide-y divide-border rounded-[var(--radius-group)] border border-border p-0", list.length > 1 && "@t5/page:grid-cols-2 @t5/page:[&>:last-child:nth-child(odd)]:col-span-full @t5/page:gap-4 @t5/page:divide-y-0 @t5/page:border-0")}>
        {list.map((p) => (
          <li key={p.patient_id ?? p.visit_id} className={cn("@container min-w-0 px-[16px] py-3", list.length > 1 && "@t5/page:rounded-[var(--radius-group)] @t5/page:border @t5/page:border-border")}>
            {/* who at the left and what beside it where there is room; else above it */}
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-x-6 gap-y-3 @min-[54em]:grid-cols-[15rem_minmax(0,1fr)]">
            <h3 className="m-0 min-w-0">
              <WhoCell patient={p} detail={p.came ? [p.mrn, arrived(p.checked_in_at, l.now, tz)].filter(Boolean).join(" · ") : p.mrn ? `${p.mrn} · tanpa kunjungan` : ""} />
            </h3>
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start divide-y divide-border">
            {p.unsigned.names.length + p.unsigned.more > 0 && <BlockedState reason={`${BLOCKER_LABEL.prescription_unsigned}: ${unsignedText(p.unsigned)}`} unblock="Dokter menandatangani resep di Pemeriksaan" />}
            {p.treatments.map((t) => (
              <section key={t.selection_item_id} aria-label={`Bahan ${t.name}`} className="grid min-w-0 gap-x-8 gap-y-2 py-3 first:pt-0 last:pb-0 @min-[64em]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
                <div className="grid min-w-0 content-start gap-1">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <h4 className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{`${t.name}${Number(t.quantity) !== 1 ? ` × ${Number(t.quantity)}` : ""}`}</h4>
                  {t.request ? <StatusBadge tone={t.request.state === "open" ? "warning" : "neutral"}>{REQUEST_STATE[t.request.state] ?? "Menunggu dikeluarkan"}</StatusBadge>
                    : t.blocker ? <StatusBadge tone={blockerTone(t.blocker)}>Belum bisa disiapkan</StatusBadge> : <StatusBadge tone="neutral">Siap disiapkan</StatusBadge>}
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
              <section key={x.id} aria-label={`Produk ${x.item.name}`} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
                <div className="grid min-w-0 flex-[1_1_15rem] gap-0.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <h4 className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{`${x.item.name} · ${amount(Number(x.quantity), x.item.unit)}`}</h4>
                    {/* without a visit the line of the patient, or the name, already says that it is a sale at the desk */}
                    {originLabel(x) && (p.came || x.source !== "counter") && <StatusBadge tone="neutral">{originLabel(x)!}</StatusBadge>}
                    {x.external_use && x.source === "prescription" && <StatusBadge tone="warning">Obat luar</StatusBadge>}
                    {x.blocker && <StatusBadge tone={blockerTone(x.blocker)}>{BLOCKER_LABEL[x.blocker]}</StatusBadge>}
                  </div>
                  {ready(x) && x.suggestion && <p className={muted}>{batchLine(x.suggestion, x.item.unit)}</p>}
                  {x.blocker === "stock_unavailable" && <p className={muted}>{d.coming[x.item.stock_item_id] ? `${d.coming[x.item.stock_item_id]}.` : "Belum ada order pembelian atau kiriman untuk barang ini."}</p>}
                </div>
                <div className="ml-auto flex min-w-0 items-center justify-end gap-2">
                  {x.blocker === "not_compounded" && <Button asChild variant="outline" size="sm"><Link href={`/apotek/serahkan/${x.id}/racik`} prefetch={false} className="no-underline">Pilih atau Buat Racikan</Link></Button>}
                  {(x.blocker === null || x.blocker === "stock_unavailable") && <PrepareForm ctx={d.ctx} dispensing={x.id} name={x.item.name} depots={l.depots} depot={x.depot?.id ?? null} short={x.blocker === "stock_unavailable"} />}
                  {/* the labels are those of everything this patient takes home (GW-3) */}
                  <RowMenu label={`Lainnya untuk ${x.item.name}, ${p.name}`} links={[{ label: "Lihat Rincian", href: `/apotek/serahkan/${x.id}`, icon: <FileText /> }, { label: "Cetak Etiket", href: `/apotek/serahkan/${x.id}/etiket`, icon: <Printer /> }]} />
                </div>
              </section>
            ))}
            </div>
            </div>
          </li>
        ))}
      </ul>
  );
  return (
    // a prepared or issued row leaves the list, so its answer is said under the title
    <Announcer>
    <ListPage as="section" title="Siapkan" subtitle="Bahan tindakan dan obat yang perlu disiapkan hari ini." toolbar={<Announcement />} secondary={[{ label: "Buka Serahkan", href: "/apotek/serahkan", icon: <PackageCheck aria-hidden="true" /> }, BACKUP_LIST]}
      state={all.length === 0 && bare.length === 0 && requests.length === 0 && d.refills.length === 0 && d.issued.length === 0 ? emptyShelf(`Belum ada yang perlu disiapkan di ${l.branch_name}.`) : { kind: "rows" }}>
      {all.length === 0 && requests.length === 0 && d.refills.length === 0 && <p role="status" className="m-0 text-sm text-muted-foreground">Semua sudah disiapkan.</p>}
      {requests.length > 0 && (
        <Section id="permintaan-bahan" title="Permintaan bahan" className="@container" description="Bahan diminta ruang tindakan dan belum dikeluarkan. Simpan Hasil di ruang menunggu sampai bahan dikeluarkan atau permintaan dibatalkan.">
          <ul aria-label="Permintaan bahan terbuka" className="m-0 grid min-w-0 list-none gap-3 p-0">
            {requests.map((r) => {
              const label = r.lines.map((x) => `${x.name} · ${amount(Number(x.requested), x.unit)}`).join(", ");
              const who = byVisit.get(r.visit_id)?.name;
              return (
                <li key={r.id} className={PREP}>
                  <div className="grid min-w-0 content-start gap-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <h3 className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{label}</h3>
                    <StatusBadge tone="warning">Menunggu dikeluarkan</StatusBadge>
                  </div>
                  <p className={muted}>{[who, `Ke ${r.room_depot}`, r.requested_by_name ? `diminta ${r.requested_by_name}` : null, clockAt(r.requested_at, tz)].filter(Boolean).join(" · ")}</p>
                  </div>
                  <IssueRequestForm ctx={d.ctx} request={r.id} label={label} depots={l.depots} cancellable={!fromSelection.has(r.id) && r.requested_as !== "pharmacist"} />
                </li>
              );
            })}
          </ul>
        </Section>
      )}
      {d.refills.length > 0 && (
        <Section id="isi-ruang" title="Isi ruang" className="@container" description="Ruang tindakan minta diisi ulang, tanpa pasien. Yang kurang boleh diisi sebagian.">
          <ul aria-label="Permintaan isi ruang" className="m-0 grid min-w-0 list-none gap-3 p-0">
            {d.refills.map((r) => (
              <li key={r.id} className={PREP}>
                <div className="grid min-w-0 content-start gap-1">
                  <h3 className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{r.depot}</h3>
                  <p className="m-0 text-sm [overflow-wrap:anywhere]">{r.lines.map((l) => `${l.name} · ${amount(l.quantity, l.unit)}`).join(", ")}</p>
                  <p className={muted}>{[r.by ? `Diminta ${r.by}` : null, clockAt(r.requested_at, tz), r.note].filter(Boolean).join(" · ")}</p>
                </div>
                <IssueRefillForm ctx={d.ctx} refill={r} depots={l.depots} />
              </li>
            ))}
          </ul>
        </Section>
      )}
      {/* From t5 two patients beside each other, each in its own box and the two of a row equally high, an odd last one over the row; a button never stands a screen away from its item. */}
      {now.length > 0 && <Section id="pasien-hari-ini" title={`Bisa disiapkan (${now.length})`} description="Batch yang disebut adalah yang paling dekat kedaluwarsanya.">{patients(now, "Bisa disiapkan")}</Section>}
      {waits.length > 0 && <Section id="belum-bisa" title={`Belum bisa disiapkan (${waits.length})`} description="Menunggu stok, kasir, atau tanda tangan dokter.">{patients(waits, "Belum bisa disiapkan")}</Section>}
      {earlier.length > 0 && (
        <Section id="hari-sebelumnya" title={`Kunjungan hari sebelumnya (${earlier.length})`} description="Kunjungannya belum ditutup. Yang sudah tidak diperlukan hilang setelah front office menutup kunjungannya.">
          {patients(earlier, "Pasien hari sebelumnya")}
        </Section>
      )}
      {bare.length > 0 && (
        <Section id="tanpa-bahan" title="Tindakan tanpa daftar bahan" className="@container">
          <Disclosure summary={`Lihat ${bare.length} tindakan`}>
            <p className="m-0 pt-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">Tidak ada bahan yang disiapkan. Bila sebenarnya perlu, minta Admin Pusat menambah bahannya di Master Layanan, bagian Resep BHP.</p>
            <ul className="m-0 grid min-w-0 list-none grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-2 p-0 pt-3 text-sm @min-[40em]:grid-cols-2 @min-[80em]:grid-cols-4">
              {[...bareBy].map(([name, l]) => <li key={name} className="grid min-w-0 content-start gap-0.5"><span className="[overflow-wrap:anywhere]">{l.length > 1 ? `${name} · ${l.length} kali` : name}</span><span className={muted}>{[...new Set(l.map((t) => t.patient.name))].join(", ")}</span></li>)}
            </ul>
          </Disclosure>
        </Section>
      )}
    </ListPage>
    <IssuedToday rows={d.issued} tz={tz} />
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
