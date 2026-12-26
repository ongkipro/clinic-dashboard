// Persetujuan Tindakan (UX-39 list, 19:89, PR-11; T-054): today's patients at the active branch with an
// examination and an active plan, with the consent state of each plan. Chips: Semua · Perlu Persetujuan ·
// Disetujui, with a filtered-empty reset. Doctor or nurse. Each row also shows the allergies, a contraindication the doctor has
// not reviewed or holds, and what the patient refuses (GAPS N05); a plan refused as a whole needs no signature.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { activeZone } from "../active-zone";
import { clockAt } from "../branch-time";
import { Suspense } from "react";
import { HariTenangScene, PilihCabangScene } from "../../../components/art/scenes";
import { ItemCell, PersonCell } from "../../../components/templates/person";
import { UntilTier } from "../../../components/templates/data-table";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { ListPage, PageTitle } from "../../../components/templates/templates";
import { LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../components/ui/worklist-refresh";
import { isNegated } from "../pemeriksaan/labels";
import { RowLink } from "../pemeriksaan/row-link";
import { loadQueue } from "./data";
import { CONSENT_STATE, isAgreed, needsConsent } from "./labels";

export const metadata: Metadata = { title: "Persetujuan Tindakan" };

// The same treatment twice in a plan is one name with its number: "Facial Glow × 2".
const counted = (names: string[]) => [...new Set(names)].map((x) => { const n = names.filter((y) => y === x).length; return n > 1 ? `${x} × ${n}` : x; }).join(", ");

const FILTERS = [
  { key: "semua", label: "Semua" },
  { key: "perlu", label: "Perlu Persetujuan" },
  { key: "disetujui", label: "Disetujui" },
] as const;

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const tz = await activeZone();
  const time = (iso: string) => clockAt(iso, tz);
  const filter = typeof q.status === "string" && FILTERS.some((f) => f.key === q.status) ? q.status : "semua";
  const d = await loadQueue();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Persetujuan Tindakan" state={{ kind: "permission", object: "persetujuan tindakan", page: "/persetujuan-tindakan", role: d.role }} />;
  if (d.kind === "no-branch") return <ListPage as="section" title="Persetujuan Tindakan" state={{ kind: "empty", message: "Pilih cabang dulu untuk melihat pasien yang perlu persetujuan.", action: "Ganti Cabang", actionHref: "/saya/cabang", art: <PilihCabangScene /> }} />;
  const needs = (v: (typeof d.queue.visits)[number]) => v.plans.some((p) => needsConsent(p.consent));
  // Who still has to sign first; the reader's own order within each.
  const open = d.queue.visits.filter((v) => !v.closed && v.plans.length > 0).sort((a, b) => Number(needs(b)) - Number(needs(a)));
  const matching = (key: string) => (key === "semua" ? open : key === "perlu" ? open.filter(needs) : open.filter((v) => isAgreed(v.plans.map((p) => p.consent))));
  const shown = matching(filter);
  type Visit = (typeof shown)[number];
  const person = (v: Visit) => ({ name: v.patient_name, href: `/persetujuan-tindakan/${v.visit_id}` });
  // What is signed for: the treatments, with the name of the plan under them; a plan refused as a whole, and an older database, has its name only.
  const what = (v: Visit) => v.plans.map((p) => (p.items?.length ? counted(p.items) : p.title)).join(", ");
  const plans = (v: Visit) => v.plans.filter((p) => p.items?.length).map((p) => p.title).join(", ");
  const status = (v: Visit) => {
    const st = CONSENT_STATE[(v.plans.find((p) => p.consent === "outdated") ?? v.plans.find((p) => p.consent === "none") ?? v.plans.find((p) => p.consent === "active") ?? v.plans[0]).consent];
    return <StatusBadge tone={st.tone}>{st.label}</StatusBadge>;
  };
  // What to know before the signature is asked. The words of Antrean Dokter for the allergy.
  const warnings = (v: Visit) => {
    const sum = (k: "refused" | "unreviewed" | "held") => v.plans.reduce((n, p) => n + (p[k] ?? 0), 0);
    const allergies = (v.patient_id && d.allergies?.get(v.patient_id)) || [];
    return (
      <>
        {allergies.length > 0 && (allergies.every(isNegated) ? <span className="text-xs text-muted-foreground">Alergi: tidak ada</span> : <StatusBadge tone="danger">{`${allergies.length} catatan alergi`}</StatusBadge>)}
        {sum("held") > 0 && <StatusBadge tone="danger">Ditahan dokter</StatusBadge>}
        {sum("unreviewed") > 0 && <StatusBadge tone="warning">Kontraindikasi belum ditinjau</StatusBadge>}
        {sum("refused") > 0 && v.plans.some((p) => p.consent !== "refused") && <StatusBadge tone="neutral">{`${sum("refused")} tindakan ditolak`}</StatusBadge>}
      </>
    );
  };
  const next = (v: Visit) => <RowLink href={`/persetujuan-tindakan/${v.visit_id}`} name={v.patient_name} step={!needs(v) ? undefined : v.plans.some((p) => p.consent === "outdated") ? "Minta Ulang" : "Minta Persetujuan"} />;
  return (
    <ListPage noun="pasien"
      as="section"
      title="Persetujuan Tindakan"
      subtitle="Pasien hari ini. Tanda tangan diminta sebelum tindakan dimulai."
      sortLabel="Status"
      sort={open.length === 0 ? undefined : FILTERS.map((f) => ({ label: f.label, href: `/persetujuan-tindakan?status=${f.key}`, active: f.key === filter, count: matching(f.key).length }))}
      state={
        open.length === 0 ? { kind: "empty", message: `Belum ada rencana tindakan hari ini di ${d.queue.branch_name}. Pasien tampil di sini setelah dokter membuat rencana tindakan.`, art: <HariTenangScene /> }
        : shown.length === 0 ? { kind: "filtered-empty", message: "Tidak ada pasien dengan status ini.", clearHref: "/persetujuan-tindakan" }
        : { kind: "rows" }
      }
    >
      {d.allergies === null && <p role="status" className="m-0 text-sm text-warning">Catatan alergi belum bisa dibaca. Tanyakan ke pasien sebelum meminta persetujuan.</p>}
      <TableOrRows label="Pasien hari ini" from="40em" rows={shown} rowKey={(v) => v.visit_id}
        columns={[
          { id: "pasien", label: "Pasien", cell: (v) => <PersonCell {...person(v)} detail={<>{v.patient_mrn}<UntilTier at="t3">{`datang ${time(v.checked_in_at)}`}</UntilTier><UntilTier at="t4">{what(v)}</UntilTier><UntilTier at="t3">{warnings(v)}</UntilTier></>} /> },
          { id: "datang", label: "Datang", at: "t3", cell: (v) => <span className="tabular whitespace-nowrap">{time(v.checked_in_at)}</span> },
          { id: "tindakan", label: "Tindakan", at: "t4", fill: true, cell: (v) => <ItemCell name={what(v)} code={plans(v) || undefined} /> },
          { id: "perhatian", label: "Perhatian", at: "t3", cell: (v) => <span className="flex min-w-0 flex-wrap gap-1.5">{warnings(v)}</span> },
          { id: "status", label: "Status", cell: status },
          { id: "aksi", label: "Aksi", numeric: true, cell: next },
        ]}
        row={(v) => (
          <WorkRow key={v.visit_id} person {...person(v)} badge={<>{status(v)}{warnings(v)}</>}
            detail={`${v.patient_mrn} · datang ${time(v.checked_in_at)} · ${what(v)}`} next={next(v)} />
        )} />
    </ListPage>
  );
}

export default function PersetujuanTindakanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title="Persetujuan Tindakan" /><LoadingList rows={4} /></>}>
        <Body searchParams={searchParams} />
      </Suspense>
      <WorklistRefresh />
    </main>
  );
}
