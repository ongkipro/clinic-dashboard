// Koreksi Pelaksana (RULEBOOK 60, 0255): treatments whose performer was corrected in the medical record while the commission still stands on the first name.
// The manager or finance asks to move it; the owner or another manager decides in Persetujuan. No patient on this page.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { WorkRow } from "../../../../components/templates/rows";
import { ListPage, RowList } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadPerformerTasks, PERFORMER_READERS } from "../data";
import { moment } from "../../ruang/record-text";
import { PerformerRequestForm } from "./form";

export const metadata: Metadata = { title: "Koreksi Pelaksana — Clinic Dashboard" };
const TITLE = "Koreksi Pelaksana";
const HREF = "/komisi/pelaksana";

async function Body() {
  const d = await loadPerformerTasks();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "koreksi pelaksana", page: HREF, roles: [...PERFORMER_READERS] as Role[], role: d.role }} />;
  if (d.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "error", message: "Koreksi pelaksana belum bisa dimuat.", retryHref: HREF }} />;
  return (
    <ListPage as="section" title={TITLE} subtitle="Tindakan yang nama pelaksananya sudah dikoreksi di rekam medis, tetapi komisinya belum pindah."
      state={d.tasks.length > 0 ? { kind: "rows" } : { kind: "empty", message: "Tidak ada komisi yang perlu dipindahkan. Pelaksana yang salah dikoreksi dulu di Ruang Tindakan oleh yang tercatat." }}>
      <RowList label={TITLE}>
        {d.tasks.map((t) => (
          <WorkRow key={t.execution_id} name={t.treatment} detail={[`Komisi ${t.from}, seharusnya ${t.to}`, t.invoice ? `Tagihan ${t.invoice}` : "Sesi paket", `Selesai ${moment(t.finished_at, t.timezone)}`, t.branch].join(" · ")}
            badge={t.pending ? <StatusBadge tone="warning">Menunggu persetujuan</StatusBadge> : undefined}
            next={t.pending ? undefined : <PerformerRequestForm ctx={d.ctx} execution={t.execution_id} staff={t.to_id} treatment={t.treatment} from={t.from} to={t.to} />} />
        ))}
      </RowList>
    </ListPage>
  );
}

export default function KoreksiPelaksanaPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body />
      </Suspense>
    </main>
  );
}
