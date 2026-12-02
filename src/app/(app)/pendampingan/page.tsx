// Pendampingan (UX-7 list, 19:86, PR-9; T-051): the BC's patients of today at the active branch, with the
// intake state and the BC Pembimbing. Status filter chips (Semua · Belum Dimulai · Draf · Terkirim) with a
// filtered-empty reset. BC only.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, PageTitle, Row, RowList } from "../../../components/templates/templates";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { loadQueue } from "./data";
import { Empty } from "../jadwal/daftar/view";
import { ZONE } from "../jadwal/labels";
import { INTAKE_STATE } from "./labels";

export const metadata: Metadata = { title: "Pendampingan — Clinic Dashboard" };

// One label per state: the chip and the row badge use the same words (labels.ts INTAKE_STATE).
const FILTERS = [
  { key: "semua", label: "Semua" },
  { key: "belum", label: INTAKE_STATE.none.label },
  { key: "draf", label: INTAKE_STATE.draft.label },
  { key: "terkirim", label: INTAKE_STATE.sent.label },
] as const;
// The branch's own clock and zone word ("08.15 WIB").
const time = (d: Date, tz: string) => `${new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz }).format(d)} ${ZONE[tz] ?? ""}`.trim();

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const filter = typeof q.status === "string" && FILTERS.some((f) => f.key === q.status) ? q.status : "semua";
  const d = await loadQueue();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Pendampingan" state={{ kind: "permission", object: "pendampingan" }} />;
  if (d.kind === "no-branch") return <ListPage as="section" title="Pendampingan" state={{ kind: "empty", message: "Pilih cabang aktif di Saya › Ganti Cabang." }} />;
  const open = d.queue.visits.filter((v) => !v.closed);
  const state = (v: (typeof open)[number]) => (v.intakeState ?? "none") as keyof typeof INTAKE_STATE;
  const shown = open.filter((v) => filter === "semua" || (filter === "belum" && !v.intakeState) || (filter === "draf" && v.intakeState === "draft") || (filter === "terkirim" && v.intakeState === "sent"));
  return (
    <ListPage
      as="section"
      title="Pendampingan"
      state={
        open.length === 0 ? { kind: "empty", message: `Belum ada pasien yang check-in hari ini di ${d.queue.branchName}. Pasien masuk ke daftar ini setelah check-in di resepsionis.` }
        : { kind: "rows" }
      }
    >
      <LinkTabs label="Status intake" ariaCurrent="true" items={FILTERS.map((f) => ({ label: f.label, href: `/pendampingan?status=${f.key}`, active: f.key === filter }))} />
      <p className="m-0 text-sm text-[var(--label-2)]">{d.queue.branchName} · pasien yang check-in hari ini</p>
      {shown.length === 0 ? (
        <Empty message="Tidak ada pasien dengan status ini." action={{ label: "Hapus Filter", href: "/pendampingan" }} />
      ) : (
        <RowList label="Pasien hari ini">
          {shown.map((v) => {
            const st = INTAKE_STATE[state(v)];
            // the BC Pembimbing only when it is another BC (on the BC's own queue it would name herself on every row)
            const guide = v.authorName && v.authorId !== d.staffId ? ` · didampingi ${v.authorName}` : "";
            return (
              <Row key={v.id} href={`/pendampingan/${v.id}`} title={v.patientName} subtitle={`${v.patientMrn} · datang ${time(v.checkedInAt, d.tz)}${guide}`}>
                {/* One link per row (Mulai Pendampingan is on the visit page): no action nested in the row link. */}
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                  {v.intakeState === "sent" && <span className="text-xs text-muted-foreground">{v.doctor === "not_started" ? "Menunggu dokter" : v.doctor === "done" ? "Selesai diperiksa dokter" : "Di dokter"}</span>}
                </div>
              </Row>
            );
          })}
        </RowList>
      )}
    </ListPage>
  );
}

export default function PendampinganPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title="Pendampingan" /><LoadingList rows={4} /></>}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
