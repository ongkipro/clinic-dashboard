// Antrean Dokter (UX-8 list, 19:85, PR-10; T-052): today's patients at the active branch with their state —
// waiting for the intake, ready, being examined, signed — the examining doctor and the allergy count. Status
// chips (Semua · Siap diperiksa · Sedang diperiksa · Ditandatangani · Menunggu intake) with a filtered-empty
// reset. Clinical readers. Refreshes itself (rank 7): ready patients first, minutes waited, an allergy badge; the doctor also sees the
// sessions left of the patient's packages (rank 8) and the drafts of earlier days (rank 10, unsigned.tsx).
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { activeZone } from "../active-zone";
import { clockAt } from "../branch-time";
import { Suspense } from "react";
import { HariTenangScene, PilihCabangScene } from "../../../components/art/scenes";
import { PersonCell, PersonName } from "../../../components/templates/person";
import { UntilTier } from "../../../components/templates/data-table";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { BACKUP_LIST } from "../daftar-cadangan/link";
import { ListPage, PageTitle } from "../../../components/templates/templates";
import { LoadingList } from "../../../components/ui/states";
import { splitName } from "../../../components/shell/sidebar";
import { StatusBadge } from "../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../components/ui/worklist-refresh";
import { packageLine } from "../../../modules/packages/sessions-left";
import type { Role } from "../../../auth/policy";
import { ChecksToday } from "../cek-online/today";
import { RequestsWaiting } from "../permintaan/waiting";
import { cameFor } from "./came-for";
import { loadQueue, READERS } from "./data";
import { noAllergySaid, QUEUE_STATE } from "./labels";
import { RowLink } from "./row-link";
import { AsDoctor } from "./section";
import { hasUnsigned, UnsignedSection } from "./unsigned";
import { queueOrder, stateOf, waitMinutes, waitText } from "./worklist";

export const metadata: Metadata = { title: "Antrean Dokter" };

const FILTERS = [
  { key: "semua", label: "Semua" },
  { key: "siap", label: "Siap diperiksa" },
  { key: "diperiksa", label: "Sedang diperiksa" },
  { key: "ditandatangani", label: "Ditandatangani" },
  { key: "menunggu", label: "Menunggu intake" },
] as const;
const TITLE = "Antrean Dokter";

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const tz = await activeZone();
  const time = (iso: string) => clockAt(iso, tz);
  const filter = typeof q.status === "string" && FILTERS.some((f) => f.key === q.status) ? q.status : "semua";
  const d = await loadQueue();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "antrean dokter", page: "/pemeriksaan", roles: [...READERS] as Role[], role: d.role }} />;
  if (d.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang dulu untuk melihat antrean dokter.", action: "Ganti Cabang", actionHref: "/saya/cabang", art: <PilihCabangScene /> }} />;
  // The records officer comes here from Salinan Rekam Medis for the records that still wait for a signature, not for the queue.
  if (d.ctx.r === "records_officer") {
    const back = { label: "Salinan Rekam Medis", href: "/salinan-rekam-medis" };
    return hasUnsigned(d.unsigned)
      ? <><PageTitle title="Tanda Tangan Rekam Medis" subtitle="Pemeriksaan yang masih menunggu tanda tangan dokter." back={back} /><UnsignedSection list={d.unsigned} isDoctor={false} /></>
      : <ListPage as="section" title="Tanda Tangan Rekam Medis" back={back} state={{ kind: "empty", message: "Semua pemeriksaan sudah ditandatangani.", art: <HariTenangScene /> }} />;
  }
  const open = queueOrder(d.queue.visits.filter((v) => !v.closed));
  const want = { siap: "ready", diperiksa: "draft", ditandatangani: "signed", menunggu: "waiting" } as const;
  const matching = (key: string) => (key === "semua" ? open : open.filter((v) => stateOf(v) === want[key as keyof typeof want]));
  const shown = matching(filter);
  type Visit = (typeof shown)[number];
  const waits = (v: Visit) => { const st = stateOf(v); return st === "ready" || st === "waiting" ? waitText(waitMinutes(v.checked_in_at, d.now)) : ""; };
  const person = (v: Visit) => ({ name: v.patient_name, href: `/pemeriksaan/${v.id}` });
  const packages = (v: Visit) => (d.packages?.get(v.patient_id) ?? []).map((p) => <span key={p.id} className="block">{packageLine(p)}</span>);
  const withPackages = shown.some((v) => d.packages?.get(v.patient_id)?.length);
  // `cautions` counts the allergy facts that are not the structured "Tidak ada alergi" answer (0144); a free-text
  // "no" is still counted, so only answers that all say no read "Alergi: tidak ada"; anything else, and an unread list, stays red.
  const allergy = (v: Visit) => v.cautions === 0 ? <span className={`text-xs ${["ask", "unknown"].includes(d.allergyAnswers.get(v.patient_id) ?? "") ? "text-warning" : "text-muted-foreground"}`}>{noAllergySaid(d.allergyAnswers.get(v.patient_id))}</span>
    : d.noAllergy.has(v.patient_id) ? <span className="text-xs text-muted-foreground">Alergi: tidak ada</span>
    : <StatusBadge tone="danger">{`${v.cautions} catatan alergi`}</StatusBadge>;
  const came = (v: Visit) => cameFor(v) && <span className="block text-foreground">{cameFor(v)}</span>;
  const status = (v: Visit) => <StatusBadge tone={QUEUE_STATE[stateOf(v)].tone}>{QUEUE_STATE[stateOf(v)].label}</StatusBadge>;
  // The way to the sheet; the examination itself starts there. A doctor may examine without the Beauty Consultant's note.
  const next = (v: Visit) => {
    const st = stateOf(v);
    return <RowLink href={`/pemeriksaan/${v.id}`} name={v.patient_name} step={!d.isDoctor ? undefined : st === "ready" || st === "waiting" ? "Periksa" : st === "draft" ? "Lanjutkan" : undefined} />;
  };
  // Beside the whole queue only: a status filter is about the patients of today. From t5 the drafts stand at the right of the queue, else under it.
  const drafts = d.signs && filter === "semua" && hasUnsigned(d.unsigned) ? <UnsignedSection list={d.unsigned} isDoctor={d.isDoctor} /> : null;
  return (
    <>
    <ListPage noun="pasien"
      as="section"
      title={TITLE}
      side={drafts ? { content: drafts, below: true } : undefined}
      subtitle="Pasien yang sudah datang hari ini. Yang siap diperiksa ada di atas."
      secondary={[BACKUP_LIST]}
      // under the title and with the page, so the title never moves (AU-people-settings-2); neither throws (ownRead)
      figures={<><ChecksToday /><RequestsWaiting /></>}
      sortLabel="Status"
      sort={open.length === 0 ? undefined : FILTERS.map((f) => ({ label: f.label, href: `/pemeriksaan?status=${f.key}`, active: f.key === filter, count: matching(f.key).length }))}
      state={
        open.length === 0 ? { kind: "empty", message: `Belum ada pasien yang check-in hari ini di ${d.queue.branch_name}.`, art: <HariTenangScene /> }
        : shown.length === 0 ? { kind: "filtered-empty", message: "Tidak ada pasien dengan status ini.", clearHref: "/pemeriksaan" }
        : { kind: "rows" }
      }
    >
      <TableOrRows label="Pasien hari ini" from="40em" rows={shown} rowKey={(v) => v.id}
        columns={[
          { id: "pasien", label: "Pasien", cell: (v) => <PersonCell {...person(v)} detail={<>{v.patient_mrn}{came(v)}<UntilTier at="t3">{[`datang ${time(v.checked_in_at)}`, waits(v)].filter(Boolean).join(" · ")}</UntilTier><UntilTier at="t3">{allergy(v)}</UntilTier>{withPackages && <UntilTier at="t5">{packages(v)}</UntilTier>}</>} /> },
          { id: "datang", label: "Datang", at: "t3", cell: (v) => <><span className="tabular whitespace-nowrap">{time(v.checked_in_at)}</span>{waits(v) && <span className="block text-xs text-muted-foreground @t4/page:whitespace-nowrap">{waits(v)}</span>}</> },
          { id: "alergi", label: "Alergi", at: "t3", cell: allergy },
          ...(withPackages ? [{ id: "paket", label: "Paket", at: "t5" as const, off: (v: Visit) => !d.packages?.get(v.patient_id)?.length, cell: (v: Visit) => (d.packages?.get(v.patient_id)?.length ? packages(v) : "Tidak ada paket") }] : []),
          { id: "status", label: "Status", cell: (v) => <>{status(v)}{v.author_name && v.author_id !== d.staffId && <span className="mt-1 block text-xs text-muted-foreground"><PersonName name={v.author_name} role="Dokter" /></span>}</> },
          { id: "aksi", label: "Aksi", numeric: true, cell: next },
        ]}
        row={(v) => (
          <WorkRow key={v.id} person {...person(v)}
            badge={<>{allergy(v)}{status(v)}</>}
            detail={<>{came(v)}{[v.patient_mrn, `datang ${time(v.checked_in_at)}`, waits(v), v.author_name && v.author_id !== d.staffId ? `diperiksa ${splitName(v.author_name, "Dokter")[0]}` : ""].filter(Boolean).join(" · ")}{packages(v)}</>}
            next={next(v)} />
        )} />
      {d.isDoctor && d.packages === null && <p role="status" className="m-0 text-xs text-muted-foreground">Sisa sesi paket belum bisa dibaca.</p>}
      {d.alsoDoctor && <AsDoctor />}
      <p className="m-0 text-xs text-muted-foreground">Pasien siap diperiksa setelah Beauty Consultant mengirim catatannya. Tanpa catatan itu pun dokter bisa mulai memeriksa.</p>
    </ListPage>
    {/* without a patient today the page has no list to stand beside */}
    {open.length === 0 && drafts}
    </>
  );
}

export default function PemeriksaanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={4} /></>}>
        <Body searchParams={searchParams} />
      </Suspense>
      <WorklistRefresh />
    </main>
  );
}
