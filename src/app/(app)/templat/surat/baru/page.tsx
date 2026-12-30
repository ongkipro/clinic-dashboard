// Buat Surat (19:92, PR-74; T-058): a draft from a letter template for one of today's visits at the branch or an earlier visit
// examined by this doctor (`?visit=` preselects it, of any age). When a visit has an examination, only its doctor writes the
// letter; after the day of the visit, only the examining doctor writes. Lists the letters already written for the preselected visit.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { FormColumns } from "../../../../../components/templates/form-page";
import { ListPage, PageTitle, Row, RowList } from "../../../../../components/templates/templates";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import { dayAt } from "../../../branch-time";
import { time } from "../../../hari-ini/labels";
import { NO_BRANCH } from "../../../ruang/labels";
import { loadNewLetter } from "../../data";
import { NewLetterForm } from "../../forms";
import { LETTER_READERS, LETTER_TYPE_LABEL } from "../../labels";

export const metadata: Metadata = { title: "Buat Surat" };

const LIST = { label: "Surat", href: "/templat/surat" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const visit = typeof q.visit === "string" ? q.visit : null;
  const d = await loadNewLetter(visit);
  if (d.kind === "redirect") redirect(d.to);
  // The menu names the readers of letters, not who writes them, so the line under the title does.
  if (d.kind === "forbidden") return <><PageTitle title="Buat Surat" subtitle="Surat dibuat oleh Dokter." back={LETTER_READERS.has(d.role ?? "") ? LIST : undefined} /><PermissionState object="pembuatan surat" roles={["doctor"]} role={d.role} /></>;
  if (d.kind === "no-branch") return <ListPage as="section" title="Buat Surat" back={LIST} state={NO_BRANCH} />;
  const visits = [
    ...d.options.visits.map((v) => ({
      visit_id: v.visit_id, disabled: v.examined_by_other,
      label: `${v.patient_name} · ${v.patient_mrn} · datang ${time(new Date(v.checked_in_at), d.timezone)}${v.examined_by_other ? " · diperiksa dokter lain" : ""}`,
    })),
    ...d.options.earlier.map((v) => ({
      visit_id: v.visit_id, disabled: false,
      label: `${v.patient_name} · ${v.patient_mrn} · kunjungan ${dayAt(v.checked_in_at, d.timezone)}`,
    })),
  ];
  const templates = d.options.templates.map((t) => ({ version_id: t.version_id, label: `${t.name} (${LETTER_TYPE_LABEL[t.letter_type]})` }));
  const head = { title: "Buat Surat", back: LIST, subtitle: `Untuk pasien hari ini di ${d.options.branch_name}, atau pasien yang Anda periksa dalam 30 hari terakhir.` };
  // The letters this visit already has: beside the form, so the same letter is not written twice; alone when there is no form.
  const letters = d.letters.length > 0 && (
    <section aria-label="Surat kunjungan ini" className="grid min-w-0 gap-2">
      <h2 className="m-0 text-base font-semibold text-foreground">Surat kunjungan ini</h2>
      <RowList label="Surat kunjungan ini">
        {d.letters.map((l) => (
          <Row key={l.id} href={`/templat/surat/${l.id}`} title={LETTER_TYPE_LABEL[l.letter_type]}
            badge={<StatusBadge tone={l.state === "signed" ? "locked" : "draft"}>{l.state === "signed" ? "Ditandatangani" : "Draf"}</StatusBadge>} />
        ))}
      </RowList>
    </section>
  );
  const formless = templates.length === 0 || visits.length === 0;
  const form = <NewLetterForm ctx={d.ctx} visits={visits} templates={templates} preset={visit && visits.some((v) => v.visit_id === visit) ? visit : null} hasEarlier={d.options.earlier.length > 0} />;
  return (
    <>
      {/* No active letter template, or nobody to write for: the reason replaces the form, whose button could do nothing. */}
      {templates.length === 0 ? (
        <ListPage as="section" {...head} state={{ kind: "blocked", reason: "Belum bisa membuat surat: belum ada templat surat yang siap dipakai", unblock: "Admin Pusat atau Penanggung Jawab Klinik membuat atau memeriksa drafnya di Pengaturan › Dokumen › Templat Dokumen" }} />
      ) : visits.length === 0 ? (
        <ListPage as="section" {...head} state={visit
          ? { kind: "empty", message: "Surat untuk kunjungan ini tidak dapat dibuat di sini. Setelah hari kunjungan, surat hanya dibuat oleh dokter yang memeriksa, di cabang tempat pasien datang.", action: "Pilih Pasien Lain", actionHref: "/templat/surat/baru" }
          : { kind: "empty", message: "Belum ada pasien hari ini di cabang ini, dan belum ada pasien yang Anda periksa dalam 30 hari terakhir." }} />
      ) : (
        <>
          <PageTitle {...head} />
          {letters ? <FormColumns side={letters}>{form}</FormColumns> : form}
        </>
      )}
      {formless && letters}
    </>
  );
}

export default function BuatSuratPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={3} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
