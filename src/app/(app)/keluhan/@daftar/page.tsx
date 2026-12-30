// The list of Keluhan (UX-28, 19:93, PR-43; T-057), beside the open complaint from t4 (../layout.tsx): the complaint tasks of the acting role.
// Filters by role: the facility head Klinis · Layanan;
// clinicians Klinis; the manager Layanan; BC, FO and central CS "Laporan Saya" (status only). One kind needs no filter. Insiden is
// another register with its own tab in the page's tab bar (nav.ts); the old address ?tab=insiden goes there. Unresolved first, most
// urgent due time first; each row says when it was reported and how much time is left or how long it is overdue (database clock).
import { cn } from "cn";
import { BarChart3, Plus } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { splitName } from "../../../../components/shell/sidebar";
import { type DataColumn, UntilTier } from "../../../../components/templates/data-table";
import { PersonCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage, Row } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { ComplaintRow } from "../../../../modules/clinical/complaints/complaints";
import type { ContactDue } from "../../../../modules/clinical/complaints/followed";
import { loadList } from "../data";
import { READERS as INCIDENT_READERS } from "../insiden/labels";
import { callDay, CATEGORY_LABEL, dayName, FLAGGERS, KIND_LABEL, left, overdueBy, RECAP_READERS, roleLabel, since, STATE, TABS, TRIAGE, when } from "../labels";

const two = (first: React.ReactNode, second: React.ReactNode) => (
  <span className="grid min-w-0 justify-items-start gap-0.5 [overflow-wrap:anywhere]"><span>{first}</span>{second && <span className="text-xs text-muted-foreground">{second}</span>}</span>
);
const what = (t: ComplaintRow) => [`Keluhan ${KIND_LABEL[t.kind].toLowerCase()}`, t.kind === "layanan" && CATEGORY_LABEL[t.category!]].filter(Boolean).join(" · ");
const state = (t: ComplaintRow) => <StatusBadge tone={STATE[t.state].tone}>{STATE[t.state].label}</StatusBadge>;
// `mine`: Laporan Saya, the reports of the reader, without their content.
const columns = (mine: boolean, now: number, triage: boolean, branches: boolean, zoneOf: (branchId: string | null) => string): [DataColumn<ComplaintRow>, ...DataColumn<ComplaintRow>[]] => [
  { id: "pasien", label: "Pasien", cell: (t) => <PersonCell name={t.patient_name} href={`/keluhan/${t.id}`} detail={<>{[t.patient_mrn, branches && t.branch_name].filter(Boolean).join(" · ")}<UntilTier at="t3"><span className="flex flex-wrap gap-1">{t.triage && <StatusBadge tone={TRIAGE[t.triage].tone}>{`Triase ${TRIAGE[t.triage].label}`}</StatusBadge>}{state(t)}</span></UntilTier></>} /> },
  { id: "keluhan", label: "Keluhan", cell: (t) => two(
    t.content && t.summary ? <span className="line-clamp-3">{t.summary}</span> : what(t),
    [t.content && t.summary && t.kind === "layanan" && CATEGORY_LABEL[t.category!], `dilaporkan ${since(t.created_at, now)}${mine ? "" : ` oleh ${splitName(t.flagged_by_name, roleLabel(t.flagged_as))[0]}`}`].filter(Boolean).join(" · "),
  ) },
  ...(triage ? [{ id: "triase", label: "Triase", at: "t3" as const, off: (t: ComplaintRow) => !t.triage, cell: (t: ComplaintRow) => (t.triage ? <StatusBadge tone={TRIAGE[t.triage].tone}>{TRIAGE[t.triage].label}</StatusBadge> : "Tidak perlu") }] : []),
  { id: "target", label: "Target respons", cell: (t) => (t.overdue ? <StatusBadge tone="danger">{overdueBy(t.due_at, now)}</StatusBadge>
    : t.state === "resolved" ? two("Selesai", when(t.resolved_at!, zoneOf(t.branch_id))) : two(left(t.due_at, now), when(t.due_at, zoneOf(t.branch_id)))) },
  { id: "status", label: "Status", at: "t3", cell: (t) => two(state(t), t.assigned_to_name && `oleh ${t.assigned_to_name}`) },
  ...(mine ? [] : [{ id: "aksi", label: "Aksi", cell: (t: ComplaintRow) => (
    <Link href={`/keluhan/${t.id}`} prefetch={false} aria-label={`Tinjau keluhan ${t.patient_name}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>Tinjau</Link>
  ) }]),
];

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const rc = await loadList(null);
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "forbidden") return <ListPage as="section" title="Keluhan" state={{ kind: "permission", object: "keluhan", page: "/keluhan", role: rc.role }} />;
  if (rc.kind === "no-branch") return <ListPage as="section" title="Keluhan" state={{ kind: "empty", message: "Pilih cabang dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  if (q.tab === "insiden" && INCIDENT_READERS.has(rc.role)) redirect("/keluhan/insiden");
  const kinds = TABS[rc.role] ?? [];
  const seg = kinds.find((k) => k === q.tab) ?? kinds.at(0) ?? "saya";
  const now = rc.nowMs;
  const late = q.lewat === "1"; // the homes count the overdue ones and open exactly those
  const done = q.status === "selesai" && !late; // the resolved ones are a view of their own, so the list says what still waits
  const at = (s: string, d: boolean) => `/keluhan?tab=${s}${d ? "&status=selesai" : ""}`;
  const all = at(seg, false);
  const of = (s: string, d = done) => rc.list.tasks.filter((t) => (s === "saya" || t.kind === s) && (late ? t.overdue : (t.state === "resolved") === d));
  const rows = of(seg);
  // Hubungi lagi (VF-2): the day to call has come or passed. The manager and the responsible doctor see every one of their branch, also a clinical one, by name only.
  const calls = q.hubungi === "1";
  const callView = rc.due.length > 0 || calls ? [{ label: "Hubungi lagi", href: "/keluhan?hubungi=1", active: calls, count: rc.due.filter((x) => x.days <= 0).length }] : [];
  if (calls) return <Calls due={rc.due} branches={rc.role === "owner" || rc.role === "central_cs"} sort={[{ label: "Belum selesai", href: "/keluhan", active: false, count: rc.list.tasks.filter((t) => t.state !== "resolved").length }, ...callView]} />;
  const views = rc.list.tasks.length === 0 && callView.length === 0 || late ? undefined : [...[false, true].map((d) => ({ label: d ? "Selesai" : seg === "saya" ? "Belum selesai" : "Perlu ditangani", href: at(seg, d), active: d === done, count: of(seg, d).length })), ...callView];
  const filters = kinds.length > 1 ? kinds.map((k) => ({ label: KIND_LABEL[k], href: late ? `/keluhan?tab=${k}&lewat=1` : at(k, done), active: k === seg, count: of(k).length })) : undefined;
  return (
    <ListPage noun="keluhan" pane as="section" title="Keluhan" subtitle={seg === "saya" ? "Status keluhan yang Anda laporkan. Isi penanganan hanya terlihat oleh tim yang menangani." : rc.role === "owner" ? "Keluhan layanan di semua cabang. Hanya untuk dibaca." : done ? "Keluhan pasien yang sudah selesai ditangani." : "Keluhan pasien yang perlu ditangani. Yang paling mendesak ada di atas."}
      primaryAction={FLAGGERS.has(rc.role) ? { label: "Laporkan Keluhan", href: "/keluhan/baru", icon: <Plus /> } : undefined}
      secondary={RECAP_READERS.has(rc.role) ? [{ label: "Rekap Bulanan", href: "/keluhan/rekap", icon: <BarChart3 /> }] : undefined} filters={filters} sortLabel="Status" sort={views}
      state={rows.length === 0 && late ? { kind: "filtered-empty", message: "Tidak ada keluhan yang lewat target.", clearHref: all } : rows.length === 0 ? { kind: "empty", message: done ? "Belum ada keluhan yang selesai." : seg === "saya" ? (rc.list.tasks.length > 0 ? "Semua keluhan yang Anda laporkan sudah selesai." : "Belum ada keluhan yang Anda laporkan.") : `Tidak ada keluhan ${KIND_LABEL[seg].toLowerCase()} yang terbuka.` } : { kind: "rows" }}>
      {late && <p className="m-0 text-sm text-muted-foreground">Hanya keluhan yang lewat target. <Link href={all} className="inline-flex min-h-[var(--target)] items-center font-medium text-foreground underline underline-offset-2">Tampilkan semua</Link></p>}
      <TableOrRows label={seg === "saya" ? "Laporan saya" : `Keluhan ${KIND_LABEL[seg]}`} columns={columns(seg === "saya", now, rows.some((t) => t.triage), rc.role === "owner", rc.zoneOf)} rows={rows} rowKey={(t) => t.id}
        row={(t) => {
          const st = STATE[t.state];
          const done = t.state === "resolved";
          const tz = rc.zoneOf(t.branch_id);
          // From t4 the row stands in the narrow list beside the complaint, which says who reported it, the target and who handles it.
          const meta = [
            t.patient_mrn,
            rc.role === "owner" && t.branch_name,
            // The filter already names the kind; Laporan Saya mixes both.
            seg === "saya" && `Keluhan ${KIND_LABEL[t.kind].toLowerCase()}`,
            t.kind === "layanan" && CATEGORY_LABEL[t.category!],
            `dilaporkan ${since(t.created_at, now)}`,
          ];
          const more = [
            seg !== "saya" && `oleh ${splitName(t.flagged_by_name, roleLabel(t.flagged_as))[0]}`,
            done ? `selesai ${when(t.resolved_at!, tz)}` : `target respons ${when(t.due_at, tz)}`,
            t.assigned_to_name && `ditangani ${t.assigned_to_name}`,
          ];
          return (
            <Row key={t.id} href={`/keluhan/${t.id}`} title={t.patient_name} subtitle={<>{meta.filter(Boolean).join(" · ")}<span className="beside:hidden">{` · ${more.filter(Boolean).join(" · ")}`}</span></>}
              badge={
                <span className="flex min-w-0 flex-wrap gap-1">
                  {t.overdue && <StatusBadge tone="danger">{overdueBy(t.due_at, now)}</StatusBadge>}
                  {t.kind === "klinis" && <StatusBadge tone={TRIAGE[t.triage!].tone}>{`Triase ${TRIAGE[t.triage!].label}`}</StatusBadge>}
                  <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                </span>
              }
              trailing={t.overdue || done ? undefined : <span className="text-xs tabular-nums text-muted-foreground">{left(t.due_at, now)}</span>}>
              {t.content && t.summary ? <p className="m-0 line-clamp-2 text-sm [overflow-wrap:anywhere]">{t.summary}</p> : null}
            </Row>
          );
        }} />
    </ListPage>
  );
}

const callColumns = (branches: boolean): [DataColumn<ContactDue>, ...DataColumn<ContactDue>[]] => [
  { id: "pasien", label: "Pasien", cell: (x) => <PersonCell name={x.patient_name} {...(x.opens ? { href: `/keluhan/${x.id}` } : {})} detail={[x.patient_mrn, branches && x.branch_name].filter(Boolean).join(" · ")} /> },
  { id: "hari", label: "Hubungi lagi", cell: (x) => two(dayName(x.next_on), x.days < 0 ? <StatusBadge tone="danger">{callText(x)}</StatusBadge> : callText(x)) },
  { id: "jenis", label: "Keluhan", cell: (x) => KIND_LABEL[x.kind] },
  { id: "oleh", label: "Direncanakan oleh", cell: (x) => splitName(x.by_name, "")[0] },
];
const callText = (x: ContactDue) => { const w = callDay(x.days); return w[0].toUpperCase() + w.slice(1); };
function Calls({ due, branches, sort }: { due: ContactDue[]; branches: boolean; sort: { label: string; href: string; active: boolean; count: number }[] }) {
  return (
    <ListPage noun="pasien" pane as="section" title="Keluhan" subtitle="Pasien yang keluhannya belum selesai dan perlu dihubungi lagi, yang paling lama ada di atas." sortLabel="Status" sort={sort}
      state={due.length === 0 ? { kind: "empty", message: "Tidak ada pasien yang perlu dihubungi lagi." } : { kind: "rows" }}>
      <TableOrRows label="Pasien yang perlu dihubungi lagi" columns={callColumns(branches)} rows={due} rowKey={(x) => x.id} row={(x) => (
        <WorkRow key={x.id} person name={x.patient_name} {...(x.opens ? { href: `/keluhan/${x.id}` } : {})} detail={[x.patient_mrn, branches && x.branch_name, `Keluhan ${KIND_LABEL[x.kind].toLowerCase()}`, dayName(x.next_on), splitName(x.by_name, "")[0]].filter(Boolean).join(" · ")}
          badge={<StatusBadge tone={x.days < 0 ? "danger" : x.days === 0 ? "warning" : "neutral"}>{callText(x)}</StatusBadge>} />
      )} />
    </ListPage>
  );
}

export default function DaftarKeluhan({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<ListPage pane as="section" title="Keluhan" state={{ kind: "loading" }} />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
