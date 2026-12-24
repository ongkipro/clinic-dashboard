// Janji Terdampak (PLAN rank 18; UX-33 "list the affected appointments", PR-48): the upcoming appointments of a performer who is absent, or
// of a room or device that cannot be used, with Hubungi and Ubah Jadwal for each. A read only: nobody is contacted and nothing is moved
// until someone presses a button. The five booking writers; owner, Admin Pusat and Central CS pick any branch, the others their own.
import { Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import type { DataColumn } from "../../../../components/templates/data-table";
import { PersonCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage, PageTitle, RowList } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_HINT, FIELD_LABEL, SECTION_H2, SURFACE_CARD } from "../../../../components/ui/form-styles";
import { StateTile } from "../../../../components/ui/state-tile";
import { LoadingList } from "../../../../components/ui/states";
import type { CalendarRow } from "../../../../modules/scheduling/appointments/appointments";
import { Empty, hours, outline, State, TwoLines, When, withWhom } from "../daftar/view";
import { loadTerdampak } from "../janji";
import { affectedFrom, affectedHref, causeValue, downText } from "../janji-text";
import { ContactLinks, tint } from "../janji-view";
import { dateText, dayLabel, localDate } from "../labels";

export const metadata: Metadata = { title: "Janji Terdampak" };
type Q = { cabang?: string; sebab?: string; dari?: string; sampai?: string };
const HEAD = { title: "Janji Terdampak", subtitle: "Cari janji yang terkena bila petugas, ruang, atau alat tidak bisa dipakai." };
const RESOURCE_WRITERS = ["owner", "admin_pusat", "manager"]; // Ruang, Bed & Alat (room_set_active, device_set_active) and Jadwal Staf (leave_add)

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadTerdampak(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "no-branch") return <ListPage as="section" {...HEAD} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  if (p.kind !== "ok") return <ListPage as="section" {...HEAD} state={{ kind: "permission", object: "janji terdampak", page: "/jadwal/terdampak", role: p.kind === "forbidden" ? p.role : undefined }} />;
  const tz = p.branch.timezone;
  const opt = (kind: "staff" | "room" | "device", group: string, rows: { id: string; name: string; active?: boolean; left?: boolean }[]) =>
    rows.map((x) => ({ value: causeValue({ kind, id: x.id }), label: x.active === false ? `${x.name} (nonaktif)` : x.left ? `${x.name} (tidak lagi di cabang ini)` : x.name, group }));
  const current = p.cause && p.cause.kind !== "staff" ? (p.cause.kind === "room" ? p.options.rooms : p.options.devices).find((x) => x.id === p.cause!.id) : undefined;
  const next = (a: CalendarRow) => ["booked", "confirmed"].includes(a.state)
    ? <Link href={`/jadwal/${a.id}?aksi=ubah${p.cause ? `&asal=${encodeURIComponent(affectedFrom(p.cause, p.from, p.to))}` : ""}`} className={outline}>Ubah Jadwal<span className="sr-only">{` ${a.patientName}`}</span></Link>
    : <Link href={`/jadwal/${a.id}`} className={outline}>Buka Janji<span className="sr-only">{` ${a.patientName}`}</span></Link>;
  const contact = (a: CalendarRow) => <ContactLinks quiet contact={p.contact[a.patientId]} patientId={a.patientId} name={a.patientName} />;
  const columns: [DataColumn<CalendarRow>, ...DataColumn<CalendarRow>[]] = [
    { id: "waktu", label: "Waktu", cell: (a) => <TwoLines main={dayLabel(localDate(a.startsAt, tz))} sub={hours(a, tz)} /> },
    { id: "pasien", label: "Pasien", cell: (a) => <PersonCell name={a.patientName} detail={a.patientMrn} href={`/jadwal/${a.id}`} /> },
    { id: "layanan", label: "Layanan", cell: (a) => <TwoLines main={a.serviceName} sub={withWhom(a)} />, fill: true },
    { id: "status", label: "Status", cell: (a) => <State a={a} /> },
    { id: "aksi", label: "Aksi", numeric: true, cell: (a) => <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">{contact(a)}{next(a)}</div> },
  ];
  return (
    <>
      <PageTitle {...HEAD} />
      <div className="min-w-0 empty:hidden"><BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/jadwal/terdampak" /></div>
      {p.down.length > 0 && (
        <section aria-labelledby="tidak-bisa" className="grid min-w-0 gap-2">
          <h2 id="tidak-bisa" className={SECTION_H2}>Tidak tersedia, tetapi masih ada janjinya</h2>
          <RowList label="Tidak tersedia">
            {p.down.map((x) => (
              <WorkRow key={`${x.kind}${x.id}`} person={x.kind === "staff"} name={x.name} detail={`${downText(x)} · ${x.count} janji`}
                next={<Link href={affectedHref(p.branch.id, { kind: x.kind, id: x.id }, localDate(x.firstAt, tz), localDate(x.lastAt, tz))} className={outline}>Lihat Janji<span className="sr-only">{` ${x.name}`}</span></Link>} />
            ))}
          </RowList>
        </section>
      )}
      <form method="get" action="/jadwal/terdampak" aria-label="Cari janji terdampak" key={`${p.branch.id}|${p.cause ? causeValue(p.cause) : ""}|${p.from}|${p.to}`} className={`${SURFACE_CARD} @container min-w-0`}>
        <input type="hidden" name="cabang" value={p.branch.id} />
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-end gap-4 @min-[36rem]:grid-cols-2 @min-[52rem]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
          <div className="grid min-w-0 gap-1.5 @min-[36rem]:col-span-2 @min-[52rem]:col-span-1">
            <label htmlFor="sebab" className={FIELD_LABEL}>Petugas, ruang, atau alat yang berhalangan</label>
            <FormSelect id="sebab" name="sebab" required requiredMessage="Pilih petugas, ruang, atau alat." placeholder="Pilih salah satu" defaultValue={p.cause ? causeValue(p.cause) : ""}
              options={[{ value: "", label: "Pilih salah satu", disabled: true }, ...opt("staff", "Petugas", p.options.performers), ...opt("room", "Ruang", p.options.rooms), ...opt("device", "Alat", p.options.devices)]} />
          </div>
          <div className="grid min-w-0 gap-1.5"><label htmlFor="dari" className={FIELD_LABEL}>Dari tanggal</label><FormDatePicker id="dari" name="dari" min={p.today} defaultValue={p.from} /></div>
          <div className="grid min-w-0 gap-1.5"><label htmlFor="sampai" className={FIELD_LABEL}>Sampai tanggal</label><FormDatePicker id="sampai" name="sampai" min={p.today} defaultValue={p.to} /></div>
          <Button type="submit" className="@min-[36rem]:col-start-2 @min-[36rem]:justify-self-end @min-[52rem]:col-start-auto"><Search aria-hidden="true" />Lihat Janji</Button>
        </div>
      </form>
      {p.unknown && <Empty message="Petugas, ruang, atau alat itu tidak ada di cabang ini, atau tidak punya janji mendatang. Pilih dari daftar." />}
      {!p.cause && !p.unknown && <Empty art={<StateTile of="search" />} message={`${p.down.length === 0 ? "Sekarang tidak ada janji yang terkena. " : ""}Untuk memeriksa rencana cuti atau perbaikan, pilih petugas, ruang, atau alat di atas, lalu tekan Lihat Janji.`} />}
      {p.cause && (
        <section aria-labelledby="daftar-terdampak" className={`${SURFACE_CARD} grid min-w-0 gap-4`}>
          <div className="grid min-w-0 gap-1">
            <h2 id="daftar-terdampak" className={SECTION_H2}>{`${p.rows.length} janji ${p.causeName}`}</h2>
            <p className={FIELD_HINT}>{`${dateText(p.from)} – ${dateText(p.to)} · ${p.branch.name}.${p.rows.length > 0 ? " Aplikasi tidak mengabari pasien dan tidak memindah janji. Hubungi pasien, lalu ubah jadwalnya satu per satu." : ""}`}</p>
            {current?.active && (
              <p className="m-0 text-sm">
                {`${p.cause.kind === "room" ? "Ruang" : "Alat"} ini masih aktif, jadi masih bisa terpilih lagi saat jadwal diubah. `}
                {RESOURCE_WRITERS.includes(p.role)
                  ? <>Nonaktifkan dulu di <Link href={`/pengaturan/cabang/${p.branch.id}#ruang`} className={tint}>Ruang, Bed &amp; Alat</Link>.</>
                  : "Minta manajer cabang menonaktifkannya dulu."}
              </p>
            )}
          </div>
          {p.rows.length === 0 ? (
            <div className="grid min-w-0 justify-items-center gap-3 py-6 text-center">
              <p role="status" className="m-0 text-sm font-medium">Tidak ada janji mendatang yang terkena pada rentang ini.</p>
              {p.cause.kind === "staff" && RESOURCE_WRITERS.includes(p.role) && (
                <Link href={`/jadwal-staf?${new URLSearchParams({ cabang: p.branch.id, minggu: p.from, staf: p.cause.id, dari: p.from, sampai: p.to })}#catat-cuti`} className={outline}>Catat Cuti atau Izin<span className="sr-only">{` ${p.causeName}`}</span></Link>
              )}
            </div>
          ) : (
            <TableOrRows label="Janji terdampak" columns={columns} rows={p.rows} rowKey={(a) => a.id} row={(a) => (
              <WorkRow key={a.id} person name={a.patientName} href={`/jadwal/${a.id}`} lead={<When day={dayLabel(localDate(a.startsAt, tz))} hours={hours(a, tz)} />} badge={<State a={a} />}
                detail={[a.patientMrn, a.serviceName, withWhom(a)].join(" · ")} next={next(a)} more={contact(a)} />
            )} />
          )}
        </section>
      )}
    </>
  );
}

export default function JanjiTerdampakPage({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle {...HEAD} /><LoadingList rows={4} label="Memuat janji terdampak" /></>}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
