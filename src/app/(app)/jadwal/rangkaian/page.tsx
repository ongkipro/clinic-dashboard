// Jadwalkan Rangkaian (FF-8, PR-6, PR-23): all sessions of a package or of a stage of the plan at once. Opened from the package card, Belum Dijadwalkan,
// the plan on the profile and the receipt. The five booking roles; only what is paid or planned and has no appointment yet can be chosen (0560).
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { PatientPick } from "../../../../components/patients/patient-pick";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { FormColumns, FormGuide, FormSection } from "../../../../components/templates/form-page";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { courseSources } from "../../../../modules/scheduling/course/course";
import { ownRead } from "../../pemeriksaan/own-read";
import { outline } from "../daftar/view";
import { loadJadwal, WRITERS } from "../data";
import { CourseForm } from "./form";
import { AskBranch } from "../../pembelian/frame";

const TITLE = "Jadwalkan Rangkaian";
export const metadata: Metadata = { title: TITLE };
type Q = { cabang?: string; pasien?: string; dari?: string };

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadJadwal({ cabang: q.cabang, pasien: q.pasien, aksi: "baru" });
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden" || (p.kind === "ok" && !p.write)) return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "pembuatan janji", roles: WRITERS as Role[], role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  if (p.kind === "choose") return <ListPage as="section" title={TITLE} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/jadwal/rangkaian" keep={q} ask="Janji di cabang mana?" about="Jam kosong dihitung per cabang." /></ListPage>;
  const back = p.patient ? { href: `/pasien/${p.patient.id}`, label: p.patient.fullName } : { href: "/jadwal", label: "Jadwal" };
  if (!p.patient) return (
    <>
      <PageTitle title={TITLE} subtitle="Buat semua janji satu paket atau rencana sekaligus." back={back} />
      <FormColumns side={<FormGuide title="Yang bisa dijadwalkan" items={["Sesi paket dan rencana yang tersisa dan belum punya janji.", "Setelah pasiennya dipilih, semua sesi disusun sekaligus dan jamnya masih bisa diubah."]} />}>
        <FormSection stacked title="Pasien">
          {/* who may not search starts from the patient's profile */}
          {p.search ? <PatientPick href={`/jadwal/rangkaian?${new URLSearchParams({ cabang: p.branch.id })}`} /> : <p className="m-0 text-sm text-muted-foreground">Buka profil pasiennya, lalu pilih jadwalkan dari paket atau rencananya.</p>}
          <div className="flex min-w-0 flex-wrap gap-2">
            {!p.search && <Link href="/pasien" className={outline}>Buka Daftar Pasien</Link>}
            {p.role !== "admin_pusat" && <Link href="/kasir/paket-saldo/belum-dijadwalkan" className={outline}>Lihat Paket Belum Dijadwalkan</Link>}
          </div>
        </FormSection>
      </FormColumns>
    </>
  );
  const own = await ownRead("course-sources", (db) => courseSources(db, p.branch.id, p.patient!.id));
  const all = own?.sources ?? [];
  const open = all.filter((x) => x.open > 0 && x.offered && x.versionId);
  const [kind, id, item] = (q.dari ?? "").split("_");
  const preset = open.find((x) => x.kind === kind && x.id === id && (!item || x.itemId === item));
  const single = <Link href={`/jadwal/baru?${new URLSearchParams({ cabang: p.branch.id, pasien: p.patient.id })}`} className={outline}>Buat Satu Janji</Link>;
  const why = !own ? "Sisa sesi belum bisa dibaca. Muat ulang halaman."
    : all.length === 0 ? "Pasien ini tidak punya sesi paket atau rencana yang tersisa."
    : all.every((x) => x.open === 0) ? "Semua sesi yang tersisa sudah punya janji."
    : `Layanan yang tersisa tidak ditawarkan di ${p.branch.name}. Pilih cabang lain.`;
  const branches = <div className="min-w-0 empty:hidden"><BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/jadwal/rangkaian" keep={{ pasien: p.patient.id, dari: q.dari }} /></div>;
  if (open.length === 0) return <ListPage as="section" title={TITLE} subtitle={p.patient.fullName} back={back} state={{ kind: "empty", message: why }} toolbar={<div className="flex min-w-0 flex-wrap items-end gap-2">{branches}{single}</div>} />;
  return (
    <>
      <PageTitle title={TITLE} subtitle={`Buat semua janji ${p.patient.fullName} di ${p.branch.name} sekaligus.`} back={back} />
      {branches}
      <CourseForm key={`${p.branch.id}|${p.patient.id}`} ctx={p.ctx} branch={p.branch.id} tz={p.branch.timezone} today={p.today} sources={open} preset={preset && `${preset.kind}|${preset.id}|${preset.itemId}`} performers={p.cal.performers} back={back.href}
        patient={{ id: p.patient.id, mrn: p.patient.mrn, fullName: p.patient.fullName, birthYear: p.patient.birthYear, maskedPhone: p.patient.maskedPhone }} />
    </>
  );
}

export default function RangkaianPage({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} back={{ label: "Jadwal", href: "/jadwal" }} /><LoadingList rows={5} label="Memuat sisa sesi" /></>}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
