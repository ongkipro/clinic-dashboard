// Logbook Alat, Sterilisasi & Limbah (UX-9 ▸ Logbook, 17:189, 19:105, PR-82; T-068): segments Sterilisasi · Kalibrasi
// & Perawatan · Limbah B3. Devices past their calibration or maintenance due date come first ("Alat lewat jatuh tempo
// kalibrasi"); the manager sets each device's schedule. Writers: doctor, nurse, therapist, manager at their active
// branch; the facility head, owner, admin pusat and auditor read (a tenant-wide reader picks the branch).
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage } from "../../../components/templates/templates";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { Entry } from "../../../modules/safety/safety";
import { loadLogbook } from "./data";
import { DeviceEntryForm, ScheduleForm, SterilizationForm, WasteForm } from "./forms";
import { date, DEVICE_TYPE, grams, KIND_LABEL, METHOD, RESULT, roleLabel, SEG, type Seg, WASTE, when } from "./labels";

export const metadata: Metadata = { title: "Logbook Alat, Sterilisasi & Limbah — Clinic Dashboard" };
const TITLE = "Logbook Alat, Sterilisasi & Limbah";
const card = "grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";
const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";

function detail(e: Entry): string {
  if (e.kind === "sterilization")
    return [METHOD[e.method!], e.cycle_no && `siklus ${e.cycle_no}`, e.items, e.device_label, e.room_name].filter(Boolean).join(" · ");
  if (e.kind === "b3_waste") return [WASTE[e.waste_category!], grams(e.quantity_grams!), e.handler_name, `manifes ${e.handover_ref}`].join(" · ");
  return [KIND_LABEL[e.kind], e.device_label, e.performer_name, e.certificate_no && `sertifikat ${e.certificate_no}`].filter(Boolean).join(" · ");
}
function badge(e: Entry) {
  if (e.kind === "sterilization") return <StatusBadge tone={e.passed ? "success" : "danger"}>{e.passed ? "Lulus" : "Gagal"}</StatusBadge>;
  if (e.kind === "calibration" || e.kind === "maintenance") return <StatusBadge tone={RESULT[e.result!].tone}>{RESULT[e.result!].label}</StatusBadge>;
  return null;
}

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const seg: Seg = SEG.some((s) => s.key === q.tab) ? (q.tab as Seg) : "sterilization";
  const cabang = typeof q.cabang === "string" ? q.cabang : undefined;
  const d = await loadLogbook(cabang, seg);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "logbook" }} />;
  if (d.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang aktif di Saya › Ganti Cabang." }} />;
  const o = d.ov;
  const bq = d.wide ? `&cabang=${d.branch.id}` : "";
  const tabs = SEG.map((s) => ({ label: s.label, href: `/logbook?tab=${s.key}${bq}`, active: s.key === seg }));
  const overdue = o.devices.filter((x) => x.schedules.some((s) => s.overdue));
  const active = o.devices.filter((x) => x.active).map((x) => ({ id: x.id, name: x.label }));
  const empty =
    seg === "sterilization" ? "Belum ada siklus sterilisasi yang dicatat." : seg === "b3_waste" ? "Belum ada serah limbah B3 yang dicatat." : "Belum ada kalibrasi atau perawatan yang dicatat.";
  return (
    // A branch role works at its active branch (the shell names it); a tenant-wide reader picks one, so the title names it.
    <ListPage as="section" title={d.wide ? `${TITLE} · ${d.branch.name}` : TITLE} filters={tabs} state={{ kind: "rows" }}>
      <div className="grid min-w-0 gap-4">
        {d.wide && d.branches.length > 1 && (
          <LinkTabs
            label="Cabang"
            ariaCurrent="true"
            items={d.branches.map((b) => ({ label: b.name, href: `/logbook?tab=${seg}&cabang=${b.id}`, active: b.id === d.branch.id }))}
          />
        )}
        {overdue.length > 0 && (
          <section aria-label="Alat lewat jatuh tempo" className={`${card} border border-[var(--danger)]`}>
            <h2 className="m-0 text-base font-semibold text-foreground">Alat lewat jatuh tempo kalibrasi atau perawatan</h2>
            <ul className="m-0 grid gap-1 pl-5">
              {overdue.flatMap((x) => x.schedules.filter((s) => s.overdue).map((s) => (
                <li key={s.id} className="[overflow-wrap:anywhere]">{`${x.label} · ${KIND_LABEL[s.kind].toLowerCase()} jatuh tempo ${date(s.next_due_on)}`}</li>
              )))}
            </ul>
          </section>
        )}
        {o.can_write && seg === "sterilization" && <SterilizationForm ctx={d.ctx} branch={d.branch.id} today={o.today} devices={active} rooms={o.rooms} />}
        {o.can_write && seg === "b3_waste" && (
          <>
            <WasteForm ctx={d.ctx} branch={d.branch.id} today={o.today} />
            <p className={muted}>Register serah limbah medis ke pengangkut berizin; pengangkutan dan pengolahan di luar aplikasi.</p>
          </>
        )}
        {seg === "calibration" && (
          <section aria-label="Alat" className="grid min-w-0 gap-2">
            <h2 className="m-0 text-base font-semibold text-foreground">Alat</h2>
            {o.can_write && active.length > 0 && <DeviceEntryForm ctx={d.ctx} branch={d.branch.id} today={o.today} devices={active} />}
            {o.devices.length === 0 ? (
              <p className={muted}>Belum ada alat di cabang ini. Tambahkan di Pengaturan › Ruang, Bed & Alat.</p>
            ) : (
              <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
                {o.devices.map((x) => (
                  <li key={x.id} className={card}>
                    <span className="font-semibold [overflow-wrap:anywhere]">{x.label}</span>
                    <span className="flex min-w-0 flex-wrap gap-1">
                      {x.schedules.some((s) => s.overdue) && <StatusBadge tone="danger">Lewat jatuh tempo</StatusBadge>}
                      {!x.active && <StatusBadge tone="neutral">Nonaktif</StatusBadge>}
                    </span>
                    <span className={muted}>
                      {[DEVICE_TYPE[x.type] ?? x.type, ...x.schedules.map((s) => `${KIND_LABEL[s.kind]} tiap ${s.interval_days} hari, berikutnya ${date(s.next_due_on)}${s.active ? "" : " (nonaktif)"}`),
                        x.schedules.length === 0 && "Belum ada jadwal"].filter(Boolean).join(" · ")}
                    </span>
                    {o.can_schedule && x.active && (
                      <div className="flex min-w-0 flex-wrap items-start gap-2">
                        {(["calibration", "maintenance"] as const).map((k) => {
                          const s0 = x.schedules.find((s) => s.kind === k);
                          return <ScheduleForm key={k} ctx={d.ctx} branch={d.branch.id} device={x.id} label={x.label} kind={k} today={o.today} s0={s0} />;
                        })}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        <section aria-label="Catatan" className="grid min-w-0 gap-2">
          <h2 className="m-0 text-base font-semibold text-foreground">Catatan</h2>
          {o.entries.length === 0 ? <p className={muted}>{empty}</p> : (
            <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
              {o.entries.map((e) => (
                <li key={e.id} className={card}>
                  <span className="font-semibold [overflow-wrap:anywhere]">{`${KIND_LABEL[e.kind]} · ${date(e.performed_on)}`}</span>
                  <span className="flex min-w-0 flex-wrap gap-1">
                    {badge(e)}
                    {e.corrected && <StatusBadge tone="warning">Dikoreksi</StatusBadge>}
                    {e.corrects && <StatusBadge tone="neutral">Koreksi</StatusBadge>}
                  </span>
                  <span className="[overflow-wrap:anywhere]">{detail(e)}</span>
                  {e.note && <span className={muted}>{e.note}</span>}
                  <span className={muted}>{`Dicatat oleh ${e.recorded_name} (${roleLabel(e.recorded_as)}) · ${when(e.recorded_at)}`}</span>
                  {/* Koreksi (D-24): the same form, prefilled, as a new entry naming this one; once per entry. */}
                  {o.can_write && !e.corrected && (
                    e.kind === "sterilization" ? <SterilizationForm ctx={d.ctx} branch={d.branch.id} today={o.today} devices={active} rooms={o.rooms} fix={e} />
                    : e.kind === "b3_waste" ? <WasteForm ctx={d.ctx} branch={d.branch.id} today={o.today} fix={e} />
                    : e.device_id ? <DeviceEntryForm ctx={d.ctx} branch={d.branch.id} today={o.today} devices={active} fix={e} />
                    : null
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
        {!o.can_write && <p className={muted}>Logbook hanya dapat dibaca oleh peran ini.</p>}
      </div>
    </ListPage>
  );
}

export default function LogbookPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
