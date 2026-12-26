// Salinan Rekam Medis (/salinan-rekam-medis; CLINICAL-39, 0228): patients who asked for a copy, passed on by the privacy officer. The branch makes
// the copy on the patient's page; a doctor checks patient and completeness; the officer then hands it over. No clinical content in this list.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../auth/policy";
import { PersonCell } from "../../../components/templates/person";
import { ListPage, PageTitle, RowList } from "../../../components/templates/templates";
import { Button } from "../../../components/ui/button";
import { LoadingList, SuccessNotice } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { unsignedExams } from "../../../modules/clinical/exam/unsigned";
import { renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { copyTasks, dataOfficers } from "../../../modules/privacy/copy-tasks";
import { ApproveCopy, OpenCopy } from "./form";
import { dateOnly, day, officerText, READERS, WAIT_HOURS } from "./labels";

export const metadata: Metadata = { title: "Salinan Rekam Medis" };
const TITLE = "Salinan Rekam Medis";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

async function load() {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden" as const, role: c?.actingRole };
  if (!c.activeBranchId) return { kind: "no-branch" as const };
  try {
    const branch = c.activeBranchId;
    return await withTenantContext(await appPool(), c, async (db) => ({ kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, rows: await copyTasks(db), officer: officerText(await dataOfficers(db)),
      // This is where the records officer starts, and who still has to sign is the other half of that work: Antrean Dokter has no menu row for them.
      unsigned: c.actingRole === "records_officer" ? (await unsignedExams(db, branch)).total : 0 }));
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden" as const, role: c.actingRole };
    throw e;
  }
}

async function Body({ searchParams }: { searchParams: Promise<{ ok?: string }> }) {
  const d = await load();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "permintaan salinan rekam medis", roles: [...READERS] as Role[], role: d.role }} />;
  if (d.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  const now = new Date().getTime();
  return (
    <ListPage noun="permintaan" as="section" title={TITLE} subtitle={`Pasien meminta salinannya lewat ${d.officer}. Dokter memeriksanya lebih dulu.`}
      secondary={d.unsigned > 0 ? [{ label: `Rekam Medis Belum Ditandatangani (${d.unsigned})`, href: "/pemeriksaan#belum-ditandatangani" }] : undefined}
      state={d.rows.length === 0 ? { kind: "empty", message: "Tidak ada permintaan salinan di cabang ini." } : { kind: "rows" }}>
      {(await searchParams).ok && <SuccessNotice message={`Salinan sudah diperiksa. Yang menyerahkannya ke pasien: ${d.officer}.`} />}
      <RowList label="Permintaan salinan rekam medis">
        {d.rows.map((t) => {
          const late = !t.approved_at && new Date(t.due_at).getTime() < now;
          return (
            <li key={t.id} className="@container min-w-0 px-[16px] py-4">
              <div className="grid min-w-0 gap-3 @min-[40rem]:grid-cols-[minmax(0,1fr)_fit-content(18rem)]">
                <div className="grid min-w-0 content-start gap-1.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <PersonCell name={t.patient_name} detail={t.mrn} href={`/pasien/${t.patient_id}`} />
                    <StatusBadge tone={t.approved_at ? "success" : late ? "danger" : "warning"}>{t.approved_at ? "Sudah diperiksa" : !t.copy ? "Belum dibuat" : t.copy.outdated ? "Perlu salinan baru" : "Menunggu diperiksa"}</StatusBadge>
                  </div>
                  <p className={muted}>{t.approved_at ? `Diperiksa ${t.approved_by}, ${day(t.approved_at)}` : `Tenggat ${day(t.due_at)}${late ? ", sudah lewat" : ""}`}</p>
                  {t.copy && <p className={muted}>{`Salinan dibuat ${t.copy.by}, ${day(t.copy.at)}, ${t.copy.records} catatan`}</p>}
                  {t.copy && t.copy.consented_on && <p className={muted}>{`Isi: semua cabang, disetujui pasien ${dateOnly(t.copy.consented_on)}`}</p>}
                  {t.copy && t.copy.left_out && <p className="m-0 text-sm text-warning [overflow-wrap:anywhere]">Hanya berisi rekam medis cabang ini. Pasien juga punya rekam medis di cabang lain; tanyakan persetujuannya bila ia meminta semuanya.</p>}
                </div>
                {(!t.approved_at || t.copy) && (
                  <div className="grid min-w-0 content-start justify-items-start gap-2">
                    {t.copy && !t.copy.outdated && <OpenCopy ctx={d.ctx} copy={t.copy.id} name={t.patient_name} />}
                    {!t.approved_at && <Button asChild variant={t.copy && !t.copy.outdated ? "ghost" : "outline"}><Link prefetch={false} href={`/pasien/${t.patient_id}?bagian=salinan`} className="no-underline">{t.copy ? "Buat Salinan Baru" : "Buat Salinan"}</Link></Button>}
                    {!t.approved_at && t.copy?.outdated && <p className={muted}>Ada rekam medis yang ditandatangani atau diperbaiki setelah salinan ini dibuat, jadi salinannya belum lengkap.</p>}
                    {t.copy && t.may_approve && <ApproveCopy ctx={d.ctx} task={t.id} copy={t.copy.id} name={t.patient_name} mrn={t.mrn} records={t.copy.records} />}
                    {!t.approved_at && t.copy && !t.copy.outdated && !t.may_approve && <p className={muted}>{d.role === "facility_head" ? `Menunggu dokter. Setelah ${WAIT_HOURS} jam Anda dapat memeriksanya.` : "Menunggu dokter memeriksa salinannya."}</p>}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </RowList>
    </ListPage>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<{ ok?: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={4} label="Memuat permintaan salinan" /></>}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
