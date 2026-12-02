// Cabang detail (UX-2, PR-2, T-036): sections Identitas, Jam Buka, Libur, Ruang & Alat, Layanan Tersedia,
// WhatsApp, Lokasi & Peta, Situs and Izin (SET-46), each with its own Simpan. Owner and Admin Pusat
// change every section; the manager changes Jam, Libur and Ruang & Alat of their own branch and reads
// the rest. The UX-2 blocked copy shows while the licence data is incomplete.
import { TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { DetailPage } from "../../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { licenceComplete } from "../../../../../modules/org/branches/branches";
import { loadBranch } from "../data";
import { ActiveToggle, AddClosureForm, DeviceForm, HoursForm, ProfileForm, RemoveClosure, RoomForm, ServicesForm } from "../forms";
import { DAYS, DEVICE_LABEL, ROOM_LABEL, TZ_LABEL } from "../labels";

export const metadata: Metadata = { title: "Cabang — Clinic Dashboard" };
const muted = "m-0 text-sm text-muted-foreground";

function Facts({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="@container m-0 grid min-w-0 grid-cols-1 gap-x-4 gap-y-1 @[30rem]:grid-cols-[minmax(0,11rem)_minmax(0,1fr)] @[30rem]:gap-y-2">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-[var(--label-2)]">{k}</dt>
          <dd className="m-0 min-w-0 [overflow-wrap:anywhere]">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
const localDate = (d: Date | null, tz: string) => (d ? new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d) : "");
const dayLabel = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = await loadBranch(id);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <PermissionState object="data cabang" />;
  if (p.kind === "not-found") notFound();
  const b = p.branch;
  const tz = b.timezone;
  const profile = (section: "identitas" | "kontak" | "lokasi" | "situs" | "izin", read: [string, string][]) =>
    p.full
      ? <ProfileForm ctx={p.ctx} branch={b.id} section={section} staff={p.staff} initial={{
          name: b.name, timezone: b.timezone, address: b.address ?? "", whatsapp_number: b.whatsappNumber ?? "", map_url: b.mapUrl ?? "",
          publish_from: localDate(b.publishFrom, tz), publish_until: localDate(b.publishUntil, tz), licence_number: b.licenceNumber ?? "", nib: b.nib ?? "",
          facility_code: b.facilityCode ?? "", satusehat_org_id: b.satusehatOrgId ?? "", responsible_staff_id: b.responsibleStaffId ?? "",
        }} />
      : <Facts rows={read} />;
  const sections = [
    { id: "identitas", label: "Identitas", content: profile("identitas", [["Nama", b.name], ["Kode", b.code], ["Zona waktu", TZ_LABEL[tz]], ["Alamat", b.address ?? "—"]]) },
    {
      id: "jam", label: "Jam Buka",
      content: <HoursForm ctx={p.ctx} branch={b.id} initial={p.hours} />,
    },
    {
      id: "libur", label: "Libur & Tutup Khusus",
      content: (
        <div className="grid min-w-0 gap-4">
          {p.closures.length === 0
            ? <p className="m-0">Belum ada libur terjadwal.</p>
            : (
              <ul aria-label="Libur terjadwal" className="m-0 grid list-none gap-3 p-0">
                {p.closures.map((c) => {
                  const label = `${dayLabel(c.date)}${c.from ? ` ${c.from}–${c.until}` : ""}`;
                  return (
                    <li key={c.id} className="grid min-w-0 content-start gap-1">
                      <span className="font-semibold">{label}{c.from ? "" : " · sehari penuh"}</span>
                      <p className={`${muted} [overflow-wrap:anywhere]`}>{c.reason}</p>
                      <RemoveClosure ctx={p.ctx} branch={b.id} id={c.id} label={label} />
                    </li>
                  );
                })}
              </ul>
            )}
          <AddClosureForm ctx={p.ctx} branch={b.id} today={p.today} />
        </div>
      ),
    },
    {
      id: "ruang", label: "Ruang & Alat",
      content: (
        <div className="grid min-w-0 gap-5">
          <div className="grid min-w-0 gap-3">
            <h3 className="m-0 text-sm font-semibold">Ruang</h3>
            {p.rooms.length === 0 && <p className="m-0">Belum ada ruang.</p>}
            {p.rooms.map((r) => (
              <div key={r.id} className="grid min-w-0 gap-2 rounded-[var(--radius-field)] border border-[var(--separator)] p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold [overflow-wrap:anywhere]">{r.name}</span>
                  <span className={muted}>{ROOM_LABEL[r.kind]}</span>
                  {!r.active && <StatusBadge tone="neutral">Nonaktif</StatusBadge>}
                </div>
                <RoomForm ctx={p.ctx} branch={b.id} room={r} />
                <ActiveToggle ctx={p.ctx} branch={b.id} id={r.id} what="room" active={r.active} name={r.name} />
              </div>
            ))}
            {/* The add form gets its own frame and heading so it never reads as a further, unnamed room. */}
            <div className="grid min-w-0 gap-2 rounded-[var(--radius-field)] border border-dashed border-[var(--separator)] p-3">
              <h4 className="m-0 text-sm font-semibold">Tambah ruang</h4>
              <RoomForm ctx={p.ctx} branch={b.id} />
            </div>
          </div>
          <div className="grid min-w-0 gap-3">
            <h3 className="m-0 text-sm font-semibold">Alat</h3>
            {p.devices.length === 0 && <p className="m-0">Belum ada alat.</p>}
            {p.devices.map((d) => (
              <div key={d.id} className="grid min-w-0 gap-2 rounded-[var(--radius-field)] border border-[var(--separator)] p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold [overflow-wrap:anywhere]">{d.label}</span>
                  <span className={muted}>{DEVICE_LABEL[d.type]}</span>
                  {!d.active && <StatusBadge tone="neutral">Nonaktif</StatusBadge>}
                </div>
                <DeviceForm ctx={p.ctx} branch={b.id} device={d} />
                <ActiveToggle ctx={p.ctx} branch={b.id} id={d.id} what="device" active={d.active} name={d.label} />
              </div>
            ))}
            <div className="grid min-w-0 gap-2 rounded-[var(--radius-field)] border border-dashed border-[var(--separator)] p-3">
              <h4 className="m-0 text-sm font-semibold">Tambah alat</h4>
              <DeviceForm ctx={p.ctx} branch={b.id} />
            </div>
            {/* F2-11 (c): the maintenance schedule of each device is kept in Logbook › Kalibrasi & Perawatan. */}
            {p.devices.length > 0 && LOGBOOK_READERS.has(p.role) && (
              <Link href="/logbook?tab=calibration" className="inline-flex min-h-[var(--target)] items-center self-start text-sm font-semibold text-primary">
                Jadwal kalibrasi dan perawatan alat di Logbook
              </Link>
            )}
          </div>
        </div>
      ),
    },
    {
      id: "layanan", label: "Layanan Tersedia",
      content: p.full
        ? (
          <div className="grid min-w-0 gap-2">
            {p.services.length === 0 && <p className="m-0">Belum ada layanan yang ditawarkan di cabang ini. Pilih layanan agar bisa dipesan.</p>}
            <ServicesForm ctx={p.ctx} branch={b.id} catalog={p.catalog} chosen={p.services} />
          </div>
        )
        : <p className="m-0">{p.services.length ? `${p.services.length} layanan ditawarkan di cabang ini.` : "Belum ada layanan yang ditawarkan di cabang ini."}</p>,
    },
    { id: "whatsapp", label: "Nomor WhatsApp", content: profile("kontak", [["WhatsApp", b.whatsappNumber ?? "—"]]) },
    { id: "lokasi", label: "Lokasi & Peta", content: profile("lokasi", [["Tautan peta", b.mapUrl ?? "—"]]) },
    {
      id: "situs", label: "Situs",
      content: (
        <div className="grid min-w-0 gap-3">
          <p className={muted}>Halaman cabang ini tampil di situs klinik pada rentang tanggal ini.</p>
          {profile("situs", [["Tayang mulai", localDate(b.publishFrom, tz) || "—"], ["Tayang sampai", localDate(b.publishUntil, tz) || "—"]])}
        </div>
      ),
    },
    {
      id: "izin", label: "Izin",
      content: profile("izin", [["Nomor izin", b.licenceNumber ?? "—"], ["NIB", b.nib ?? "—"], ["Kode fasyankes", b.facilityCode ?? "—"], ["ID SATUSEHAT", b.satusehatOrgId ?? "—"]]),
    },
  ];
  const gaps = [!b.licenceNumber && "nomor izin", !b.nib && "NIB", !b.responsibleStaffId && "penanggung jawab", !b.satusehatOrgId && "ID SATUSEHAT"].filter(Boolean);
  return (
    <DetailPage
      title={b.name}
      subtitle={`Cabang · ${b.code} · ${TZ_LABEL[tz]}`}
      status={licenceComplete(b) ? { tone: "success", label: "Data izin lengkap" } : { tone: "warning", label: "Data izin belum lengkap" }}
      sections={sections}
      timeline={p.history?.map((h) => ({ at: h.at, label: `${SECTION_LABEL[h.section] ?? "Data cabang"} diubah`, detail: h.by ? `oleh ${h.by}` : undefined }))}
    >
      {/* One warning row (icon + words) naming what is missing and where it is filled; the UX-2 copy stays verbatim. */}
      {!licenceComplete(b) && (
        <div role="note" className="flex min-w-0 items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft/55 px-3 py-2 text-sm">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
          <p className="m-0 min-w-0 [overflow-wrap:anywhere]">
            <span className="font-semibold text-[var(--warning)]">Cabang belum punya kredensial SATUSEHAT</span>
            {` · belum diisi: ${gaps.join(", ")}. `}
            {p.full && <a href="#izin" className="font-semibold text-primary">Lengkapi di bagian Izin</a>}
          </p>
        </div>
      )}
      {/* The section jump list is hidden below 700 px by the template; give compact screens the same anchors. */}
      <nav aria-label="Bagian (ponsel)" className="flex min-w-0 gap-1 overflow-x-auto min-[700px]:hidden">
        {sections.map((s) => (
          <a key={s.id} href={`#${s.id}`} className="inline-flex min-h-[var(--target)] shrink-0 items-center rounded-md border border-border bg-muted/60 px-3 text-sm font-medium text-muted-foreground no-underline">
            {s.label}
          </a>
        ))}
      </nav>
      <p className={muted}>Hari ini di cabang: {dayLabel(p.today)} ({DAYS[new Date(`${p.today}T12:00:00Z`).getUTCDay()]}).</p>
    </DetailPage>
  );
}

// branch_changed sections (0058) as words for the Riwayat panel.
const SECTION_LABEL: Record<string, string> = {
  created: "Cabang dibuat", profile: "Profil cabang", hours: "Jam buka", closures: "Libur & tutup khusus", rooms: "Ruang", devices: "Alat", services: "Layanan tersedia",
};
const LOGBOOK_READERS = new Set(["doctor", "nurse", "therapist", "manager", "facility_head", "owner", "admin_pusat", "auditor"]);

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<LoadingList label="Memuat cabang" />}>
      <Body params={params} />
    </Suspense>
  );
}
