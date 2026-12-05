// Keluhan (UX-28, 19:93, PR-43; T-057): the complaint tasks of the acting role. Segments by role: the facility
// head Klinis · Layanan · Insiden; clinicians Klinis · Insiden; the manager Layanan · Insiden; BC Laporan Saya ·
// Insiden; FO and central CS "Laporan Saya" (status only). Unresolved first, most urgent due time first; each row
// says when it was reported and how much time is left (database clock). The Insiden segment opens the incident
// register (/keluhan/insiden, T-068) for the roles that may read it; `?tab=insiden` still shows the link card.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, Row, RowList } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { loadList } from "./data";
import { READERS as INCIDENT_READERS } from "./insiden/labels";
import { CATEGORY_LABEL, HANDLES, KIND_LABEL, left, since, STATE, TRIAGE, when } from "./labels";

export const metadata: Metadata = { title: "Keluhan — Clinic Dashboard" };

type Seg = "klinis" | "layanan" | "insiden" | "saya";
function segments(role: string): Seg[] {
  const h = HANDLES[role] ?? [];
  return [...(h.length === 0 ? (["saya"] as const) : h), ...(INCIDENT_READERS.has(role) ? (["insiden"] as const) : [])];
}
const SEG_LABEL: Record<Seg, string> = { klinis: "Klinis", layanan: "Layanan", insiden: "Insiden", saya: "Laporan Saya" };
// Badges inside the row link may wrap at 200 % text instead of pushing the row sideways.
const wrap = "whitespace-normal text-left";

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const rc = await loadList(null);
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "forbidden") return <ListPage as="section" title="Keluhan" state={{ kind: "permission", object: "keluhan" }} />;
  if (rc.kind === "no-branch") return <ListPage as="section" title="Keluhan" state={{ kind: "empty", message: "Pilih cabang aktif di Saya › Ganti Cabang." }} />;
  const segs = segments(rc.role);
  const seg: Seg = typeof q.tab === "string" && (segs as string[]).includes(q.tab) ? (q.tab as Seg) : segs[0];
  // Insiden is another register, not a filter of this list: its segment opens the register itself.
  const tabs = segs.length > 1 ? segs.map((s) => ({ label: SEG_LABEL[s], href: s === "insiden" ? "/keluhan/insiden" : `/keluhan?tab=${s}`, active: s === seg })) : undefined;
  const flag = { label: "Laporkan Keluhan", href: "/keluhan/baru" };
  if (seg === "insiden") {
    return (
      <ListPage as="section" title="Keluhan" primaryAction={flag} filters={tabs} state={{ kind: "rows" }}>
        <div className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
          <p className="m-0 text-sm text-muted-foreground">Insiden keselamatan pasien (KTD, KNC, KTC, KPC, sentinel) dicatat dan ditangani di register insiden.</p>
          <Link href="/keluhan/insiden" className={`${buttonVariants({ variant: "outline", size: "default" })} justify-self-start no-underline`}>Buka Register Insiden</Link>
        </div>
      </ListPage>
    );
  }
  const now = rc.nowMs;
  const rows = rc.list.tasks.filter((t) => seg === "saya" || t.kind === seg);
  return (
    <ListPage as="section" title="Keluhan" primaryAction={flag} filters={tabs}
      state={rows.length === 0 ? { kind: "empty", message: seg === "saya" ? "Belum ada keluhan yang Anda laporkan." : `Tidak ada keluhan ${KIND_LABEL[seg].toLowerCase()} yang terbuka.` } : { kind: "rows" }}>
      {seg === "saya" && <p className="m-0 text-sm text-[var(--label-2)]">Status keluhan yang Anda laporkan. Isi penanganan hanya terlihat oleh tim yang menangani.</p>}
      <RowList label={seg === "saya" ? "Laporan saya" : `Keluhan ${KIND_LABEL[seg]}`}>
        {rows.map((t) => {
          const st = STATE[t.state];
          const done = t.state === "resolved";
          const meta = [
            t.patient_mrn,
            // The segment already names the kind; Laporan Saya mixes both.
            seg === "saya" && `Keluhan ${KIND_LABEL[t.kind].toLowerCase()}`,
            t.kind === "layanan" && CATEGORY_LABEL[t.category!],
            `dilaporkan ${since(t.created_at, now)}${seg === "saya" ? "" : ` oleh ${t.flagged_by_name}`}`,
            done ? `selesai ${when(t.resolved_at!)}` : `target respons ${when(t.due_at)} (${left(t.due_at, now)})`,
            t.assigned_to_name && `ditangani ${t.assigned_to_name}`,
          ];
          return (
            <Row key={t.id} href={`/keluhan/${t.id}`} title={t.patient_name} subtitle={meta.filter(Boolean).join(" · ")}
              trailing={
                <span className="flex min-w-0 flex-wrap justify-end gap-1">{/* Row wraps the badges under the title (HYG-AUDIT-70); a 45 % cap squeezed them */}
                  {t.kind === "klinis" && <StatusBadge tone={TRIAGE[t.triage!].tone} className={wrap}>{`Triase ${TRIAGE[t.triage!].label}`}</StatusBadge>}
                  {t.overdue && <StatusBadge tone="danger" className={wrap}>Lewat target</StatusBadge>}
                  <StatusBadge tone={st.tone} className={wrap}>{st.label}</StatusBadge>
                </span>
              }>
              {t.content && t.summary ? <p className="m-0 text-sm [overflow-wrap:anywhere]">{t.summary}</p> : null}
            </Row>
          );
        })}
      </RowList>
    </ListPage>
  );
}

export default function KeluhanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
