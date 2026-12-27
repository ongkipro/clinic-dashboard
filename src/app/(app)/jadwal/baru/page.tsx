// Janji Baru (PLAN rank 17; UX-5 ▸ Buat Janji, PR-6, PR-81): one page to book an appointment: patient, service, performer, date, slot,
// channel. The old address /jadwal?aksi=baru (and ?pasien=) leads here. Saving opens the appointment's page, so a reload never books
// again. The five booking writers; FO and Central CS search the patient here, the others start from the patient's profile.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { loadJadwal, WRITERS } from "../data";
import { BookForm } from "../janji-forms";
import { OpenComplaint } from "../../keluhan/open-mark";
import { AskBranch } from "../../pembelian/frame";

export const metadata: Metadata = { title: "Janji Baru" };
type Q = { cabang?: string; tanggal?: string; pasien?: string; kontrol?: string; dokter?: string; setelah?: string; jam?: string; layanan?: string; dari?: string }; // dokter, jam, layanan, dari: a free place on Papan
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REGISTER = ["fo_cashier", "central_cs"]; // the roles with Pasien Baru (nav quick actions)

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadJadwal({ cabang: q.cabang, tanggal: q.tanggal, pasien: q.pasien, aksi: "baru" });
  if (p.kind === "redirect") redirect(p.to);
  // Not a menu page, so no `page`: the roles are the calendar's writers.
  if (p.kind === "forbidden" || (p.kind === "ok" && !p.write)) return <ListPage as="section" title="Janji Baru" state={{ kind: "permission", object: "pembuatan janji", roles: WRITERS as Role[], role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage as="section" title="Janji Baru" state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  if (p.kind === "choose") return <ListPage as="section" title="Janji Baru" state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/jadwal/baru" keep={q} ask="Janji di cabang mana?" about="Jam kosong dihitung per cabang." /></ListPage>;
  const day = p.day < p.today ? p.today : p.day;
  // Tambah Janji untuk Pasien Ini: the slots from the end of the first appointment, on its own day.
  const after = typeof q.setelah === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(q.setelah) ? { day, from: q.setelah } : undefined;
  const jam = typeof q.jam === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(q.jam) ? q.jam.replace(":", ".") : "";
  const back = `/jadwal?${new URLSearchParams({ cabang: p.branch.id, tanggal: day, ...(q.dari === "papan" ? { tampilan: "papan" } : {}) })}`;
  return (
    <>
      <PageTitle title="Janji Baru" subtitle={`Buat janji pasien di ${p.branch.name}.`} back={{ href: back, label: "Jadwal" }} />
      <div className="min-w-0 empty:hidden"><BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/jadwal/baru" keep={{ tanggal: day, pasien: p.patient?.id }} /></div>
      {p.patient && <Suspense fallback={null}><OpenComplaint patient={p.patient.id} name={p.patient.fullName} /></Suspense>}
      <BookForm key={`${p.branch.id}|${p.patient?.id ?? ""}`} control={typeof q.kontrol === "string" && UUID.test(q.kontrol) ? q.kontrol : undefined} ctx={p.ctx} branch={p.branch.id} tz={p.branch.timezone} date={day} today={p.today} services={p.dp?.dp_booking ? p.services : p.services.map((x) => ({ ...x, dp: null }))} performers={p.cal.performers} performer={p.cal.performers.find((x) => x.id === q.dokter)?.id} service={p.services.find((x) => x.versionId === q.layanan)?.versionId} hour={jam} canSearch={p.search}
        after={after} register={REGISTER.includes(p.role)} back={back}
        patient={p.patient && { id: p.patient.id, mrn: p.patient.mrn, fullName: p.patient.fullName, birthYear: p.patient.birthYear, maskedPhone: p.patient.maskedPhone }} />
    </>
  );
}

export default function JanjiBaruPage({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title="Janji Baru" back={{ label: "Jadwal", href: "/jadwal" }} /><LoadingList rows={4} label="Memuat formulir janji" /></>}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
