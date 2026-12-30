// The first tab of the profile (AU-front-5): the allergy and the open complaint first, then one card per question of the role (overviewParts in tabs.ts). Each card reads
// on its own through the reader of its own tab, so one refusal never empties the page, and nobody sees here what the role could not open before.
import "server-only";
import Link from "next/link";
import { Button } from "../../../../components/ui/button";
import type { Db } from "../../../../db/rls/context";
import { openComplaintHandler } from "../../../../modules/clinical/complaints/followed";
import { patientCautions } from "../../../../modules/clinical/intake/intake";
import { listMedia } from "../../../../modules/clinical/media/media";
import { PLAN_READERS, patientPlans } from "../../../../modules/clinical/plans/plans";
import { shortDay } from "../../../../modules/clinical/plans/words";
import { PROGRESS_READERS } from "../../../../modules/clinical/progress/progress";
import { happened, type Progress, RESULT } from "../../../../modules/clinical/progress/words";
import { RESULT_READERS } from "../../../../modules/clinical/results/results";
import { ROUTINE_READERS } from "../../../../modules/clinical/routine/routine";
import { packageLine, sessionsLeft } from "../../../../modules/packages/sessions-left";
import { lastSessions } from "../../../../modules/treatment/record";
import { dayAt, todayAt } from "../../branch-time";
import { rp } from "../../kasir/labels";
import { ComplaintBadge } from "../../keluhan/complaint-badge";
import { CHIP_LABEL } from "../../pendampingan/labels";
import { ANGLE_LABEL, defaultPair, isPhoto, MOMENT_LABEL, type Photo } from "../../pemeriksaan/_media/labels";
import { Img } from "../../pemeriksaan/_media/photos";
import { AllergyAnswer } from "../../pemeriksaan/allergy-answer";
import { ownRead } from "../../pemeriksaan/own-read";
import { CautionBox } from "../../pemeriksaan/section";
import { skinText } from "../../ruang/last-sessions";
import { loadProgress } from "./perkembangan-part";
import { stepText } from "./rencana-part";
import { NURSES, type Tabs } from "./tabs";

const muted = "m-0 max-w-[70ch] text-sm text-muted-foreground [overflow-wrap:anywhere]";
const HERE_ONLY = "Belum bisa dimuat. Isinya dibaca di cabang tempat pasien pernah datang atau punya janji.";
const IN_VISIT = "tampil saat pasien sedang berkunjung di cabang ini.";
const Go = ({ to, children }: { to: string; children: string }) => <Button asChild variant="outline" size="sm"><Link href={to} prefetch={false} className="no-underline">{children}</Link></Button>;
const Foot = ({ children }: { children: React.ReactNode }) => <div className="flex min-w-0 flex-wrap gap-2 empty:hidden">{children}</div>;
const Part = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="grid min-w-0 gap-1 text-sm"><h3 className="m-0 text-xs font-normal text-muted-foreground">{title}</h3>{children}</div>
);
type Row = { key: string; what: string; when: string };
const Rows = ({ label, rows }: { label: string; rows: Row[] }) => (
  <ul aria-label={label} className="m-0 grid min-w-0 list-none divide-y divide-border p-0 text-sm">
    {rows.map((r) => (
      <li key={r.key} className="flex min-w-0 flex-wrap justify-between gap-x-4 gap-y-0.5 py-2 first:pt-0 last:pb-0">
        <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{r.what}</span><span className="text-muted-foreground [overflow-wrap:anywhere]">{r.when}</span>
      </li>
    ))}
  </ul>
);

export async function AllergyNow({ patient }: { patient: string }) {
  return <CautionBox cautions={await ownRead("patient-allergy", (db) => patientCautions(db, patient))} none={<AllergyAnswer patient={patient} />} unread="Alergi belum dapat ditampilkan · tanyakan ke pasien" />;
}

/** An open complaint and who works on it; whoever may not open it reads only that there is one. */
export async function ComplaintNow({ patient, name, tz }: { patient: string; name: string; tz: string }) {
  const c = await ownRead("patient-complaint", (db) => openComplaintHandler(db, patient));
  if (!c) return null;
  return (
    <div data-slot="keluhan-terbuka" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <ComplaintBadge id={c.id} name={name} />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {c.work ? `${c.work.by ? `Ditangani ${c.work.by}` : "Belum ada yang menangani"}, target selesai ${dayAt(c.work.due, tz)}.` : "Tanyakan ke manajer atau Penanggung Jawab Klinik siapa yang menanganinya."}
      </span>
    </div>
  );
}

/** The open visit of the patient at the active branch (visits_read decides); nurse and therapist need it for what came before. */
const openVisit = async (db: Db, patient: string, branch: string | null): Promise<string | undefined> => (await db.query<{ id: string }>(
  `select id from visits where (patient_id = $1 or patient_id in (select m.merged_id from patient_merges m where m.survivor_id = $1 and m.undone_at is null))
      and branch_id = $2 and closed_at is null order by checked_in_at desc limit 1`, [patient, branch])).rows[0]?.id;

const newest = <T extends { at: string }>(list: readonly T[]): T[] => [...list].sort((a, b) => (a.at < b.at ? 1 : -1));
function skinOf(p: Progress): string[] {
  const type = newest(p.exams ?? []).find((e) => e.values.fitzpatrick);
  const seen = newest(p.skin).find((s) => s.chips.length > 0);
  return [
    ...(type ? [`Fitzpatrick ${type.values.fitzpatrick}, dicatat ${type.doctor} ${shortDay(type.on)}`] : []),
    ...(seen ? [`${seen.chips.map((c) => CHIP_LABEL[c] ?? c).join(", ")}, dicatat ${seen.by} ${shortDay(seen.on)}`] : []),
  ];
}

export async function TreatmentsNow({ role, patient, branch }: { role: string; patient: string; branch: string | null }) {
  let skin: string[];
  let rows: Row[];
  let result: string | null = null;
  if (NURSES.includes(role)) {
    const d = await ownRead("patient-last-sessions", async (db) => { const v = await openVisit(db, patient, branch); return { last: v ? await lastSessions(db, v) : null }; });
    if (!d) return <p className={muted}>Kulit dan tindakan belum dapat ditampilkan. Muat ulang halaman.</p>;
    if (!d.last) return <p className={muted}>{`Jenis kulit dan tindakan sebelumnya ${IN_VISIT}`}</p>;
    skin = d.last.skin ? [skinText(d.last.skin)] : [];
    rows = d.last.recent.map((s) => ({ key: s.execution_id, what: s.name, when: `${dayAt(s.finished_at, s.timezone)}, ${s.performer}` }));
  } else {
    const p = await loadProgress(patient);
    if (!p) return <p className={muted}>{HERE_ONLY}</p>;
    skin = skinOf(p);
    rows = happened(p, (c) => c).filter((d) => d.treatments.length > 0).slice(0, 3).map((d) => ({ key: d.on, what: d.treatments.join(", "), when: shortDay(d.on) }));
    const e = newest(p.evaluations ?? [])[0];
    result = e ? `${RESULT[e.result]} setelah ${e.title} tahap ${e.stage}. ${e.next_step}` : null;
  }
  return (
    <div className="grid min-w-0 gap-4">
      <Part title={NURSES.includes(role) ? "Jenis kulit (Fitzpatrick)" : "Kulit"}>{skin.length === 0 ? <p className="m-0">{NURSES.includes(role) ? "Belum dicatat dokter." : "Belum dicatat."}</p> : skin.map((x) => <p key={x} className="m-0 font-medium [overflow-wrap:anywhere]">{x}</p>)}</Part>
      {result && <Part title="Hasil terakhir menurut dokter"><p className="m-0 [overflow-wrap:anywhere]">{result}</p></Part>}
      <Part title={NURSES.includes(role) ? "Tindakan sebelum kunjungan ini" : "Tindakan terakhir"}>{rows.length === 0 ? <p className="m-0">Belum pernah mendapat tindakan.</p> : <Rows label="Tindakan terakhir" rows={rows} />}</Part>
      {PROGRESS_READERS.includes(role) && <Foot><Go to={`/pasien/${patient}/perkembangan`}>Lihat Perkembangan</Go></Foot>}
    </div>
  );
}

export async function PlanNow({ role, patient, branch }: { role: string; patient: string; branch: string | null }) {
  const nurse = NURSES.includes(role);
  const [plans, left] = await Promise.all([
    PLAN_READERS.includes(role) ? ownRead("patient-plans", (db) => patientPlans(db, patient)) : undefined,
    ownRead("patient-sessions-left", async (db) =>
      nurse && !(await openVisit(db, patient, branch)) ? ("later" as const) : ((await sessionsLeft(db, [patient])).get(patient) ?? [])),
  ]);
  return (
    <div className="grid min-w-0 gap-4">
      {plans === null && <p className={muted}>{HERE_ONLY}</p>}
      {plans && plans.plans.length === 0 && <p className={muted}>Belum ada rencana yang berjalan. Dokter membuatnya di lembar pemeriksaan.</p>}
      {plans?.plans.map((p) => (
        <div key={p.id} className="grid min-w-0 gap-0.5 text-sm"><h3 className="m-0 text-sm font-semibold [overflow-wrap:anywhere]">{p.title}</h3><p className="m-0 [overflow-wrap:anywhere]">{stepText(p, plans.today)}</p></div>
      ))}
      <Part title="Sisa sesi paket">
        {left === null ? <p className={muted}>Sisa sesi belum dapat ditampilkan. Tanyakan ke kasir.</p>
          : left === "later" ? <p className={muted}>{`Sisa sesi ${IN_VISIT}`}</p>
          : left.length === 0 ? <p className="m-0">Tidak ada paket aktif.</p>
          : <ul className="m-0 grid list-none gap-1 p-0">{left.map((x) => <li key={x.id} className="[overflow-wrap:anywhere]">{packageLine(x)}</li>)}</ul>}
      </Part>
      <Foot>
        {plans && plans.plans.length > 0 && <Go to={`/pasien/${patient}?bagian=rencana`}>Buka Rencana</Go>}
        {ROUTINE_READERS.includes(role) && <Go to={`/pasien/${patient}?bagian=rutinitas`}>Rutinitas di Rumah</Go>}
      </Foot>
    </div>
  );
}

/** Two photos at most: the first and the newest of one view, else the newest. A photo of an intimate area never stands here; it opens in Foto & Dokumen. */
export async function PhotosNow({ role, patient, tz }: { role: string; patient: string; tz: string }) {
  const all = await ownRead("patient-photos", (db) => listMedia(db, patient));
  if (!all) return <p className={muted}>Foto belum dapat ditampilkan. Muat ulang halaman.</p>;
  const photos: Photo[] = all.filter(isPhoto).filter((p) => p.area !== "intimate");
  const shown = defaultPair(photos) ?? [...photos].sort((a, b) => (a.taken_at < b.taken_at ? 1 : -1)).slice(0, 1);
  const caption = (p: Photo) => [p.moment && MOMENT_LABEL[p.moment], ANGLE_LABEL[p.angle], dayAt(p.taken_at, tz)].filter(Boolean).join(", ");
  return (
    <div className="grid min-w-0 gap-3">
      {shown.length === 0 ? <p className={muted}>Belum ada foto yang dapat Anda buka.</p> : (
        <div className="grid min-w-0 max-w-[26rem] grid-cols-2 gap-2">
          {shown.map((p) => (
            <figure key={p.id} className="m-0 grid min-w-0 content-start gap-1">
              <Img id={p.id} width={p.thumb_width ?? p.width} height={p.thumb_height ?? p.height} thumb={!!p.thumb_width} label={`Foto ${caption(p)}`} href={{ url: `/pasien/foto/${p.id}`, label: "Buka foto ukuran penuh" }} />
              <figcaption className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{caption(p)}</figcaption>
            </figure>
          ))}
        </div>
      )}
      <Foot>
        {all.length > 0 && <Go to={`/pasien/${patient}?bagian=foto`}>Semua Foto</Go>}
        {RESULT_READERS.includes(role) && <Go to={`/pasien/${patient}/hasil`}>Gambar Hasil</Go>}
      </Foot>
    </div>
  );
}

/** What the desk asks first: is something unpaid, and what is left of the package. The rows were read with the profile (loadTabs). */
export function MoneyNow({ tabs, patient }: { tabs: Tabs; patient: string }) {
  const { invoices, packages, paidNotDone } = tabs;
  const open = invoices.kind === "ok" ? invoices.data.rows.filter((x) => x.outstanding > 0) : [];
  const active = packages.kind === "ok" ? packages.data.packages.filter((x) => x.state === "active") : [];
  return (
    <div className="grid min-w-0 gap-4">
      <Part title="Belum dibayar">
        {invoices.kind !== "ok" ? <p className={muted}>Tagihan belum bisa dimuat. Pastikan Anda sudah memilih cabang di Saya › Ganti Cabang.</p>
          : open.length === 0 ? <p className="m-0">{invoices.data.scope === "tenant" ? "Tidak ada tagihan yang belum lunas." : "Tidak ada tagihan yang belum lunas di cabang ini."}</p> : (
            <ul aria-label="Tagihan belum lunas" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
              {open.map((x) => (
                <li key={x.id} className="flex min-h-[var(--target)] min-w-0 flex-wrap items-center justify-between gap-x-4">
                  <Link href={`/kasir/${x.id}`} prefetch={false} className="inline-flex min-h-[var(--target)] min-w-0 items-center font-medium [overflow-wrap:anywhere]">{x.number ?? "Tagihan"}</Link>
                  <span className="font-semibold tabular-nums">{rp(x.outstanding)}</span>
                </li>
              ))}
            </ul>
          )}
      </Part>
      <Part title="Paket & Saldo">
        {packages.kind !== "ok" ? <p className={muted}>Paket belum bisa dimuat.</p> : (
          <>
            {active.length === 0 ? <p className="m-0">Tidak ada paket aktif.</p>
              : active.map((x) => <p key={x.id} className="m-0 [overflow-wrap:anywhere]">{`${x.name}: sisa ${x.sessions.filter((s) => s.state === "available").length} sesi, berlaku sampai ${shortDay(x.last_day.slice(0, 10))}`}</p>)}
            <p className="m-0">{`Saldo ${rp(packages.data.balance)}`}</p>
          </>
        )}
      </Part>
      {paidNotDone.kind === "ok" && paidNotDone.data.length > 0 && <Part title="Sudah dibayar, belum dikerjakan"><p className="m-0 [overflow-wrap:anywhere]">{paidNotDone.data.map((x) => `${x.name} ${x.quantity} kali`).join(", ")}</p></Part>}
      <Foot><Go to={`/pasien/${patient}?bagian=paket-saldo`}>{"Buka Paket & Tagihan"}</Go></Foot>
    </div>
  );
}

export function VisitsNow({ tabs, tz, patient }: { tabs: Tabs; tz: string; patient: string }) {
  if (tabs.visits.kind !== "ok") return <p className={muted}>Kunjungan belum bisa dimuat.</p>;
  const rows = tabs.visits.data.filter((v) => !v.cancelled); // a cancelled arrival is no visit; Riwayat kunjungan names it
  const today = todayAt(tz);
  return (
    <div className="grid min-w-0 gap-3">
      {rows.length === 0 ? <p className={muted}>Belum ada kunjungan di cabang yang dapat Anda lihat.</p> : (
        <Rows label="Kunjungan terakhir" rows={rows.slice(0, 3).map((v) => ({
          key: v.id, what: `${dayAt(v.checkedInAt, tz)}${todayAt(tz, new Date(v.checkedInAt)) === today ? " (hari ini)" : ""}`, when: `${v.branch}${v.closed ? "" : ", sedang berjalan"}`,
        }))} />
      )}
      {rows.length > 3 && <Foot><Go to={`/pasien/${patient}?bagian=kunjungan`}>Semua Kunjungan</Go></Foot>}
    </div>
  );
}
