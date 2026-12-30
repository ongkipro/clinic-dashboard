// Logbook Alat, Sterilisasi & Limbah (UX-9 ▸ Logbook, 17:189, 19:105, PR-82; T-068): tabs Sterilisasi · Kalibrasi
// & Perawatan · Limbah B3 · Kit Darurat · Suhu Penyimpanan (the last two and stored waste: 0227, register-views.tsx). 50 entries a page. Devices past their calibration or maintenance due date stand above every tab ("Alat lewat jatuh tempo
// kalibrasi"); the manager sets each device's schedule. Writers: doctor, nurse, therapist, manager at their active
// branch, the pharmacist for kit and temperatures; the facility head, owner, admin pusat and auditor read (a tenant-wide reader picks the branch).
import type { Metadata } from "next";
import { cn } from "cn";
import { CalendarX2, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BranchSelect } from "../../../components/shell/branch-select";
import { splitName } from "../../../components/shell/sidebar";
import { type DataColumn, Pager } from "../../../components/templates/data-table";
import { FormSection } from "../../../components/templates/form-page";
import { ItemCell, PersonCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { ListPage } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { Device, Entry } from "../../../modules/safety/safety";
import { WRITERS as BOOKERS } from "../jadwal/data";
import { AskBranch } from "../pembelian/frame";
import { loadLogbook } from "./data";
import { DeviceEntryForm, ScheduleForm, SterilizationForm, WasteForm } from "./forms";
import { date, DEVICE_TYPE, grams, KIND_LABEL, KIT_OPENERS, METHOD, RESULT, roleLabel, SEG, type Seg, WASTE, when } from "./labels";
import { KitCheckForm, KitDecisionForm, KitOpenedForm, StoredWasteForm, TemperatureForm } from "./register-forms";
import { KitSection, PlaceSection, registerLine, RegisterMarks, registerQuiet, StoredSection } from "./register-views";

export const metadata: Metadata = { title: "Logbook Alat, Sterilisasi & Limbah" };
const TITLE = "Logbook Alat, Sterilisasi & Limbah";
const muted = "m-0 text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]";
const OUT = cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline");
const join = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(" · ");

// What an entry says, in the table and in the rows of a narrow window: its line, the quiet facts under it and its badges.
const line = (e: Entry) => registerLine(e) ?? (e.kind === "sterilization" ? e.items! : e.kind === "b3_waste" ? join(WASTE[e.waste_category!], grams(e.quantity_grams!)) : join(KIND_LABEL[e.kind], e.device_label));
const quiet = (e: Entry) => registerQuiet(e) ?? (e.kind === "sterilization" ? join(METHOD[e.method!], e.cycle_no && `siklus ${e.cycle_no}`, e.device_label, e.room_name)
  : e.kind === "b3_waste" ? (e.closes?.length ? `${e.closes.length} catatan limbah disimpan ikut diserahkan` : "") : join(e.performer_name, e.certificate_no && `sertifikat ${e.certificate_no}`));
const manifest = (e: Entry) => `manifes ${e.handover_ref}`;
const Marks = ({ e }: { e: Entry }) => (
  <span className="flex min-w-0 flex-wrap gap-1 empty:hidden">
    {e.kind === "sterilization" && <StatusBadge tone={e.passed ? "success" : "danger"}>{e.passed ? "Lulus" : "Gagal"}</StatusBadge>}
    {e.result && <StatusBadge tone={RESULT[e.result].tone}>{RESULT[e.result].label}</StatusBadge>}
    <RegisterMarks e={e} />
    {e.corrected && <StatusBadge tone="warning">Dikoreksi</StatusBadge>}
    {e.corrects && <StatusBadge tone="neutral">Koreksi</StatusBadge>}
  </span>
);
const Line = ({ e }: { e: Entry }) => <span className="grid min-w-0"><ItemCell name={line(e)} code={quiet(e) || undefined} />{e.note && <span className={muted}>{e.note}</span>}{e.kind === "sterilization" && !e.passed && !e.corrected && <span className="text-xs font-medium text-destructive">Belum steril. Sterilkan ulang dan catat hasilnya sebelum dipakai.</span>}</span>;

const day: DataColumn<Entry> = { id: "tanggal", label: "Tanggal", cell: (e) => <span className="whitespace-nowrap">{date(e.performed_on)}</span> };
const result: DataColumn<Entry> = { id: "hasil", label: "Hasil", cell: (e) => <Marks e={e} /> };
const by = (tz: string): DataColumn<Entry> => ({
  id: "oleh", label: "Dicatat oleh",
  cell: (e) => <PersonCell name={e.recorded_name} role={roleLabel(e.recorded_as)} detail={`${roleLabel(e.recorded_as)} · ${when(e.recorded_at, tz)}`} />,
});
// What each log type shows between its date and who recorded it.
const COLUMNS: Record<Seg, DataColumn<Entry>[]> = {
  sterilization: [{ id: "isi", label: "Alat yang disterilkan", fill: true, cell: (e) => <Line e={e} /> }, result],
  calibration: [{ id: "isi", label: "Alat", fill: true, cell: (e) => <Line e={e} /> }, result],
  b3_waste: [
    { id: "isi", label: "Limbah", fill: true, cell: (e) => <span className="grid min-w-0 gap-1"><Line e={e} />{(e.kind === "waste_stored" || e.corrected || e.corrects) && <Marks e={e} />}</span> },
    { id: "pengangkut", label: "Pengangkut", off: (e) => e.kind === "waste_stored", cell: (e) => e.kind === "waste_stored" ? (e.handed_over ? "Tertulis di catatan serah" : "Belum diangkut") : <ItemCell name={e.handler_name!} code={manifest(e)} /> },
  ],
  emergency_kit: [{ id: "isi", label: "Kejadian", fill: true, cell: (e) => <Line e={e} /> }, result],
  temperature: [{ id: "isi", label: "Tempat dan suhu", fill: true, cell: (e) => <Line e={e} /> }, result],
};
const ABOUT: Record<Seg, string> = {
  sterilization: "Catatan alat yang disterilkan di cabang ini.",
  calibration: "Jadwal serta catatan kalibrasi dan perawatan alat di cabang ini.",
  b3_waste: "Limbah medis yang disimpan dan diserahkan ke pengangkut berizin. Pengangkutan dan pengolahan dicatat di luar aplikasi.",
  emergency_kit: "Pemeriksaan, pemakaian dan daftar isi kit darurat di cabang ini.",
  temperature: "Suhu kulkas dan ruang penyimpanan obat di cabang ini.",
};
const EMPTY: Record<Seg, string> = {
  sterilization: "Belum ada siklus sterilisasi yang dicatat.",
  calibration: "Belum ada kalibrasi atau perawatan yang dicatat.",
  b3_waste: "Belum ada limbah B3 yang dicatat.",
  emergency_kit: "Belum ada pemeriksaan kit yang dicatat.",
  temperature: "Belum ada suhu yang dicatat.",
};

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const seg: Seg = SEG.some((s) => s.key === q.tab) ? (q.tab as Seg) : "sterilization";
  const cabang = typeof q.cabang === "string" ? q.cabang : undefined;
  const at = typeof q.hal === "string" && /^[1-9]\d{0,4}$/.test(q.hal) ? Number(q.hal) : 1;
  const d = await loadLogbook(cabang, seg, at);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "logbook", page: "/logbook", role: d.role }} />;
  if (d.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  if (d.kind === "choose") return <ListPage as="section" title={TITLE} state={{ kind: "rows" }}><AskBranch branches={d.branches} path="/logbook" keep={{ tab: seg }} ask="Cabang mana yang ingin dilihat?" about="Logbook dicatat per cabang." /></ListPage>;
  const o = d.ov;
  const bq = d.wide ? `&cabang=${d.branch.id}` : "";
  const pageHref = (n: number) => `/logbook?tab=${seg}${bq}${n > 1 ? `&hal=${n}` : ""}`;
  if (at > 1 && o.entries.length === 0) redirect(pageHref(1)); // a page past the end
  const overdue = o.devices.flatMap((x) => x.schedules.filter((s) => s.overdue).map((s) => ({ ...s, label: x.label })));
  const active = o.devices.filter((x) => x.active).map((x) => ({ id: x.id, name: x.label }));
  const form = { ctx: d.ctx, branch: d.branch.id, today: o.today };

  const opens = seg === "emergency_kit" && KIT_OPENERS.has(d.ctx.r);
  const fixes = o.can_write || opens || (seg === "emergency_kit" && o.can_decide);
  // Koreksi (D-24): the same form, prefilled, as a new entry naming this one; once per entry. A corrected
  // entry keeps its form without a button (`over`): the answer of the correction stands there, not nowhere.
  const fix = (e: Entry) => e.kind === "sterilization" ? <SterilizationForm {...form} devices={active} rooms={o.rooms} fix={e} />
    : e.kind === "b3_waste" ? <WasteForm {...form} fix={e} stored={o.stored} />
    : e.kind === "waste_stored" ? !e.handed_over && <StoredWasteForm {...form} fix={e} />
    : e.kind === "temperature" ? <TemperatureForm {...form} places={o.places} fix={e} />
    : e.kit_event === "check" ? o.can_write && <KitCheckForm {...form} fix={e} contents={o.kit_list?.contents} />
    : e.kit_event === "opened" ? opens && <KitOpenedForm {...form} fix={e} patients={d.patients} />
    : e.kit_event === "decision" ? o.can_decide && <KitDecisionForm {...form} fix={e} />
    : e.device_id ? <DeviceEntryForm {...form} devices={active} fix={e} />
    : null;
  const columns: [DataColumn<Entry>, ...DataColumn<Entry>[]] = [day, ...COLUMNS[seg], by(d.tz), ...(fixes ? [{ id: "aksi", label: "Aksi", cell: fix }] : [])];
  const entries = (
    <TableOrRows key="catatan" label={`Catatan ${SEG.find((s) => s.key === seg)!.label}`} columns={columns} rows={o.entries} rowKey={(e) => e.id} row={(e) => {
      const as = roleLabel(e.recorded_as);
      return (
        <WorkRow key={e.id} name={line(e)} badge={<Marks e={e} />} detail={join(date(e.performed_on), quiet(e), e.kind === "b3_waste" && join(e.handler_name, manifest(e)))} next={fixes && fix(e)}>
          {e.note && <p className={muted}>{e.note}</p>}
          <p className={muted}>{`Dicatat oleh ${splitName(e.recorded_name, as)[0]} · ${as} · ${when(e.recorded_at, d.tz)}`}</p>
        </WorkRow>
      );
    }} />
  );
  const first = (at - 1) * o.page_size + 1;
  const more = o.total > o.page_size && <Pager key="batas" text={`Menampilkan catatan ${first} sampai ${first + o.entries.length - 1} dari ${o.total}.`} pages={{ current: at, count: Math.ceil(o.total / o.page_size), href: pageHref }} />;

  const schedule = (x: Device, kind: "calibration" | "maintenance") => {
    const s = x.schedules.find((v) => v.kind === kind);
    return (
      <span className="grid min-w-0 justify-items-start gap-1.5 [overflow-wrap:anywhere]">
        <span className={s ? undefined : "text-muted-foreground"}>{s ? `Tiap ${s.interval_days} hari, berikutnya ${date(s.next_due_on)}` : "Belum ada jadwal"}</span>
        {s?.overdue && <StatusBadge tone="danger">Lewat jatuh tempo</StatusBadge>}
        {s && !s.active && <StatusBadge tone="neutral">Jadwal nonaktif</StatusBadge>}
        {o.can_schedule && x.active && <ScheduleForm {...form} device={x.id} label={x.label} kind={kind} s0={s} />}
      </span>
    );
  };
  const off = (x: Device) => !x.active && <StatusBadge tone="neutral">Alat nonaktif</StatusBadge>;
  const action = seg === "emergency_kit" ? (o.can_write || opens) && <>{opens && <KitOpenedForm {...form} patients={d.patients} />}{o.can_write && <KitCheckForm {...form} contents={o.kit_list?.contents} />}</>
    : !o.can_write ? undefined
    : seg === "temperature" ? o.places.some((x) => x.active) && <TemperatureForm {...form} places={o.places} />
    : seg === "sterilization" ? <SterilizationForm {...form} devices={active} rooms={o.rooms} last={at === 1 ? o.entries.find((e) => !e.corrected) : undefined} />
    : seg === "b3_waste" ? <><StoredWasteForm {...form} /><WasteForm {...form} stored={o.stored} /></>
    : active.length > 0 ? <><Link href="/logbook/alat/lapor" className={OUT}><TriangleAlert aria-hidden="true" />Laporkan Alat Bermasalah</Link><DeviceEntryForm {...form} devices={active} /></> : undefined;
  return (
    <ListPage noun="catatan" as="section" title={TITLE} subtitle={`${ABOUT[seg]}${o.can_write || opens || o.can_place ? "" : " Peran Anda hanya dapat membaca logbook."}`} actionSlot={action && <div className="flex min-w-0 flex-wrap gap-2">{action}</div>}
      tabsLabel="Jenis catatan" tabs={SEG.map((s) => ({ label: s.label, href: `/logbook?tab=${s.key}${bq}`, active: s.key === seg }))}
      branch={<BranchSelect ctx={d.ctx} branches={d.branches} active={d.branch.id} path="/logbook" keep={{ tab: seg }} />}
      toolbar={overdue.length > 0 && (
        <section aria-label="Alat lewat jatuh tempo" className="grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-destructive/30 bg-danger-soft px-4 py-3 text-sm">
          <h2 className="m-0 text-sm font-semibold text-destructive">Alat lewat jatuh tempo kalibrasi atau perawatan</h2>
          <ul className="m-0 grid gap-1 pl-5">
            {overdue.map((s) => <li key={s.id} className="[overflow-wrap:anywhere]">{`${s.label} · ${KIND_LABEL[s.kind].toLowerCase()} jatuh tempo ${date(s.next_due_on)}`}</li>)}
          </ul>
          {seg !== "calibration" && <Link href={`/logbook?tab=calibration${bq}`} className={cn(OUT, "justify-self-start")}>Buka Kalibrasi & Perawatan</Link>}
        </section>
      )}
      state={(seg === "sterilization" || seg === "b3_waste") && o.entries.length === 0 ? { kind: "empty", message: EMPTY[seg] } : { kind: "rows" }}>
      {seg === "sterilization" ? [entries, more] : seg !== "calibration" ? (
        <>
          {seg === "temperature" && !o.can_write && <p className={muted}>Suhu dicatat oleh Dokter, Perawat, Terapis, Apoteker, atau Manajer cabang ini.</p>}
          {seg === "b3_waste" ? <StoredSection stored={o.stored} today={o.today} /> : seg === "emergency_kit" ? <KitSection o={o} common={form} /> : at === 1 && <PlaceSection o={o} common={form} />}
          <FormSection stacked title="Catatan">
            {o.entries.length === 0 ? <p className={muted}>{EMPTY[seg]}</p> : entries}
            {more}
          </FormSection>
        </>
      ) : (
        <>
          <FormSection stacked title="Alat" description="Jadwal kalibrasi dan perawatan setiap alat."
            action={BOOKERS.includes(d.ctx.r) && <Link href={`/jadwal/terdampak?cabang=${d.branch.id}`} className={OUT}><CalendarX2 aria-hidden="true" />Lihat janji yang terdampak</Link>}>
            {o.devices.length === 0 ? (
              <p className={muted}>Belum ada alat di cabang ini. Tambahkan di Pengaturan › Ruang, Bed & Alat.</p>
            ) : (
              <TableOrRows label="Alat dan jadwalnya" rows={o.devices} rowKey={(x) => x.id} columns={[
                { id: "alat", label: "Alat", cell: (x) => <ItemCell name={x.label} code={DEVICE_TYPE[x.type] ?? "Alat"} badge={off(x)} /> },
                { id: "kalibrasi", label: "Kalibrasi", cell: (x) => schedule(x, "calibration") },
                { id: "perawatan", label: "Perawatan", cell: (x) => schedule(x, "maintenance") },
              ]} row={(x) => (
                <WorkRow key={x.id} name={x.label} detail={DEVICE_TYPE[x.type] ?? "Alat"} badge={off(x)}>
                  <dl className="m-0 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3 text-sm">
                    {(["calibration", "maintenance"] as const).map((k) => <div key={k} className="grid min-w-0 content-start gap-0.5"><dt className={muted}>{KIND_LABEL[k]}</dt><dd className="m-0">{schedule(x, k)}</dd></div>)}
                  </dl>
                </WorkRow>
              )} />
            )}
          </FormSection>
          <FormSection stacked title="Catatan" description={o.entries.length > 0 && !more ? `Menampilkan ${o.entries.length} catatan` : undefined}>
            {o.entries.length === 0 ? <p className={muted}>{EMPTY.calibration}</p> : entries}
            {more}
          </FormSection>
        </>
      )}
    </ListPage>
  );
}

export default function LogbookPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
