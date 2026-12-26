// Cabang detail (UX-2, PR-2, T-036), in the column of Pengaturan (../../frame.tsx): five tabs (?bagian=) over the sections Identitas, Nomor WhatsApp, Lokasi & Peta, Situs, Jam Buka,
// Libur, Ruang, Alat, Layanan Tersedia and Izin (SET-46), each with its own Simpan, and Riwayat for the Owner. Owner and Admin Pusat
// change every section; the manager changes Jam, Libur and Ruang & Alat of their own branch and reads
// the rest. The UX-2 blocked copy shows while the branch has no SATUSEHAT organisation ID.
import { TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { DataTable } from "../../../../../components/templates/data-table";
import { FormRow, FormSection } from "../../../../../components/templates/form-page";
import { PersonCell } from "../../../../../components/templates/person";
import { TwoStacks } from "../../../../../components/templates/settings-frame";
import { PageTitle } from "../../../../../components/templates/templates";
import type { Role } from "../../../../../auth/policy";
import { Announcement, Announcer } from "../../../../../components/ui/announcer";
import { BELOW, menuFor } from "../../../../../components/shell/nav";
import { LinkTabs } from "../../../../../components/ui/link-tabs";
import { LoadingList } from "../../../../../components/ui/states";
import { Button } from "../../../../../components/ui/button";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { formatPhone } from "../../../../../lib/phone";
import { type Interval, licenceComplete, licenceGaps } from "../../../../../modules/org/branches/branches";
import { PengaturanFrame, PengaturanRefused } from "../../frame";
import { type DetailData, loadBranch } from "../data";
import { ClosingCard, CodeForm } from "../closing";
import { CopyBranchForm } from "../copy-form";
import { changeLines, leftLines } from "../history";
import { ActiveToggle, AddClosureForm, DeviceForm, HoursForm, ProfileForm, RemoveClosure, RoomForm, ServicesForm } from "../forms";
import { ABOUT, DAYS, DEVICE_LABEL, MIN_OPEN_HOURS, ROOM_LABEL, shortDays, TABS, type TabId, TZ_LABEL, drawnProfile } from "../labels";
import { OpenSection } from "./open-section";
import { ResponsibleNote } from "./responsible-note";

export const metadata: Metadata = { title: "Cabang" };
const muted = "m-0 text-sm text-muted-foreground";
const LIST = "m-0 grid list-none divide-y divide-border p-0";
const ITEM = "flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0";
const Empty = () => <span className="text-muted-foreground">Belum diisi</span>;
const factRows = (rows: [string, string | null | undefined][]) => rows.map(([k, v]) => <FormRow key={k} label={k}><p className="m-0 text-sm [overflow-wrap:anywhere]">{v || <Empty />}</p></FormRow>);

const localDate = (d: Date | null, tz: string) => (d ? new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d) : "");
const dayLabel = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

type Data = Extract<DetailData, { kind: "ok" }>;

function HoursTable({ hours }: { hours: Interval[] }) {
  return (
    <table className="w-full border-collapse text-sm">
      <caption className="sr-only">Jam buka per hari</caption>
      <tbody className="divide-y divide-border">
        {[1, 2, 3, 4, 5, 6, 0].map((d) => {
          const open = hours.filter((h) => h.weekday === d);
          return (
            <tr key={d}>
              <th scope="row" className="w-2/5 py-2 pr-4 text-left align-top font-medium @min-[36rem]:w-[35.5%]">{DAYS[d]}</th>
              <td className="py-2 tabular-nums">{open.length ? open.map((h) => `${h.opens}–${h.closes}`.replaceAll(":", ".")).join(", ") : <span className="text-muted-foreground">Tutup</span>}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function ShortHours({ hours }: { hours: Interval[] }) {
  const days = shortDays(hours);
  if (days.length === 0) return null;
  return <p role="note" className="m-0 text-sm text-warning [overflow-wrap:anywhere]">{`${days.map((d) => DAYS[d]).join(", ")} buka kurang dari ${MIN_OPEN_HOURS} jam. Standar klinik meminta layanan rawat jalan paling sedikit ${MIN_OPEN_HOURS} jam sehari. Jam ini tetap berlaku.`}</p>;
}

// Only the cards of the open tab.
function cardsOf(tab: TabId, p: Data): React.ReactNode {
  const b = p.branch;
  const tz = b.timezone;
  const profile = (section: "identitas" | "kontak" | "lokasi" | "situs" | "izin", title: string, facts: [string, string | null | undefined][], description?: string, startOpen = false) => {
    const read = factRows(facts);
    return p.full
      ? <ProfileForm title={title} description={description} ctx={p.ctx} branch={b.id} section={section} seen={drawnProfile(b, section)} staff={p.staff} read={read} startOpen={startOpen} initial={{
          name: b.name, timezone: b.timezone, address: b.address ?? "", whatsapp_number: b.whatsappNumber ?? "", map_url: b.mapUrl ?? "",
          publish_from: localDate(b.publishFrom, tz), publish_until: localDate(b.publishUntil, tz), licence_number: b.licenceNumber ?? "", nib: b.nib ?? "",
          facility_code: b.facilityCode ?? "", satusehat_org_id: b.satusehatOrgId ?? "", responsible_staff_id: b.responsibleStaffId ?? "",
        }} />
      : <FormSection title={title} description={description}>{read}</FormSection>;
  };
  switch (tab) {
    case "profil": {
      const from = localDate(b.publishFrom, tz);
      const until = localDate(b.publishUntil, tz);
      return (
        <TwoStacks left={<>
          {profile("identitas", "Identitas", [["Nama cabang", b.name], ["Kode", b.code], ["Zona waktu", TZ_LABEL[tz]], ["Alamat", b.address]])}
          {p.closing && !p.closing.code_used && <FormSection title="Kode Cabang" description="Kode belum dipakai di tagihan atau struk, jadi masih bisa diperbaiki."><FormRow label={b.code}><div className="@min-[36rem]:text-right"><CodeForm ctx={p.ctx} branch={b.id} code={b.code} /></div></FormRow></FormSection>}
          {profile("lokasi", "Lokasi & Peta", [["Tautan peta", b.mapUrl]])}
        </>} right={<>
          {profile("kontak", "Nomor WhatsApp", [["Nomor", b.whatsappNumber && formatPhone(b.whatsappNumber)]])}
          {profile("situs", "Situs", [["Tayang mulai", from && dayLabel(from)], ["Tayang sampai", until ? dayLabel(until) : from && "Tanpa batas"]],
            from ? "Halaman cabang ini tampil di situs klinik pada rentang tanggal ini." : "Halaman cabang ini belum tampil di situs klinik karena tanggal mulai belum diisi.")}
          {p.closing && <ClosingCard ctx={p.ctx} branch={b.id} name={b.name} today={p.today} lastDay={b.closesOn} lastDayLabel={b.closesOn && dayLabel(b.closesOn)} only={p.closing.last && !b.closedAt}
            closed={b.closedAt && `Ditutup ${dayLabel(localDate(b.closedAt, tz))} oleh ${p.closing.closed_by ?? "staf"}. Hari terakhir buka ${dayLabel(b.closesOn ?? "")}.`} left={leftLines(p.closing.left, (href) => pagesOf(p.role).has(href))} />}
        </>} />
      );
    }
    case "jam":
      return (
        <>
          <HoursForm ctx={p.ctx} branch={b.id} initial={p.hours} read={<div className="grid min-w-0 gap-3"><HoursTable hours={p.hours} /><ShortHours hours={p.hours} /></div>} />
          <FormSection title="Libur & Tutup Khusus" description={`Hari ini di cabang: ${DAYS[new Date(`${p.today}T12:00:00Z`).getUTCDay()]}, ${dayLabel(p.today)}.`}>
            <Announcement />
            {p.closures.length === 0
              ? <p className="m-0 text-sm text-muted-foreground">Belum ada libur terjadwal.</p>
              : (
                <ul aria-label="Libur terjadwal" className={LIST}>
                  {p.closures.map((c) => {
                    const label = `${dayLabel(c.date)}${c.from ? ` ${c.from}–${c.until}`.replaceAll(":", ".") : ""}`;
                    return (
                      <li key={c.id} className={ITEM}>
                        <div className="grid min-w-0 flex-[1_1_12rem] gap-0.5">
                          <span className="text-sm font-medium">{label}{c.from ? "" : " · sehari penuh"}</span>
                          <p className={`${muted} [overflow-wrap:anywhere]`}>{c.reason}</p>
                        </div>
                        <RemoveClosure ctx={p.ctx} branch={b.id} id={c.id} label={label} />
                      </li>
                    );
                  })}
                </ul>
              )}
            <FormRow label="Tambah libur" help="Untuk hari libur, renovasi atau tutup lebih awal.">
              <AddClosureForm ctx={p.ctx} branch={b.id} today={p.today} />
            </FormRow>
          </FormSection>
        </>
      );
    case "ruang":
      return (
        <>
          <FormSection title="Ruang" description="Ruang yang aktif dipakai saat menjadwalkan janji temu." action={<RoomForm ctx={p.ctx} branch={b.id} />}>
            {p.rooms.length === 0 ? <p className="m-0 text-sm text-muted-foreground">Belum ada ruang.</p> : (
              <ul aria-label="Ruang" className={LIST}>
                {p.rooms.map((r) => (
                  <Resource key={r.id} name={r.name} detail={[ROOM_LABEL[r.kind], r.satusehatLocationId && `ID lokasi SATUSEHAT ${r.satusehatLocationId}`].filter(Boolean).join(" · ")} active={r.active}>
                    <RoomForm ctx={p.ctx} branch={b.id} room={r} />
                    <ActiveToggle ctx={p.ctx} branch={b.id} id={r.id} what="room" active={r.active} name={r.name} />
                  </Resource>
                ))}
              </ul>
            )}
          </FormSection>
          <FormSection title="Alat" description="Alat yang aktif dipakai saat menjadwalkan janji temu." action={<DeviceForm ctx={p.ctx} branch={b.id} />}>
            {p.devices.length === 0 ? <p className="m-0 text-sm text-muted-foreground">Belum ada alat.</p> : (
              <ul aria-label="Alat" className={LIST}>
                {p.devices.map((d) => (
                  <Resource key={d.id} name={d.label} detail={DEVICE_LABEL[d.type]} active={d.active}>
                    <DeviceForm ctx={p.ctx} branch={b.id} device={d} />
                    <ActiveToggle ctx={p.ctx} branch={b.id} id={d.id} what="device" active={d.active} name={d.label} />
                  </Resource>
                ))}
              </ul>
            )}
            {/* F2-11 (c): the maintenance schedule of each device is kept in Logbook › Kalibrasi & Perawatan. */}
            {p.devices.length > 0 && LOGBOOK_READERS.has(p.role) && (
              <FormRow label="Kalibrasi dan perawatan" help="Jadwal setiap alat dicatat di Logbook.">
                <div className="@min-[36rem]:text-right"><Button asChild variant="outline"><Link href={`/logbook?tab=calibration&cabang=${b.id}`} className="no-underline">Buka Logbook</Link></Button></div>
              </FormRow>
            )}
          </FormSection>
        </>
      );
    case "layanan":
      return p.full
        ? <ServicesForm ctx={p.ctx} branch={b.id} catalog={p.catalog} chosen={p.services} />
        : <FormSection title="Layanan Tersedia"><p className="m-0 text-sm">{p.services.length ? `${p.services.length} layanan ditawarkan di cabang ini.` : "Belum ada layanan yang ditawarkan di cabang ini."}</p></FormSection>;
    case "izin":
      // Incomplete: filling it in is why the reader came, so the form is open.
      return profile("izin", "Izin", [["Nomor izin", b.licenceNumber], ["NIB", b.nib], ["Kode fasyankes", b.facilityCode], ["ID organisasi SATUSEHAT", b.satusehatOrgId],
        ["Penanggung jawab", b.responsibleStaffId && (p.staff.find((s) => s.id === b.responsibleStaffId)?.name ?? (p.full ? "Staf yang dipilih tidak ditemukan" : "Sudah dipilih"))]],
      "Izin dan penanggung jawab klinik di cabang ini.", !licenceComplete(b));
    case "riwayat":
      return (
        <FormSection stacked title="Perubahan Terakhir" description={p.history?.length ? `Menampilkan ${p.history.length} perubahan terakhir pada data cabang ini.` : undefined}>
          {!p.history?.length ? <p className="m-0 text-sm text-muted-foreground">Belum ada riwayat.</p> : (
            <div>
              <DataTable caption="Riwayat perubahan" from="32em" rows={p.history} columns={[
                { id: "apa", label: "Perubahan", cell: (h) => <Change section={h.section} changes={h.changes} /> },
                { id: "oleh", label: "Oleh", cell: (h) => (h.by ? <PersonCell name={h.by} /> : "Tidak tercatat") },
                { id: "waktu", label: "Waktu", cell: (h) => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: tz }).format(new Date(h.at))} ${TZ_LABEL[tz].split(" ")[0]}` },
              ]} />
            </div>
          )}
        </FormSection>
      );
  }
}

// One change: the part, then what became different. Lines from before 0588 name the part only.
function Change({ section, changes }: { section: string; changes: Parameters<typeof changeLines>[1] }) {
  const lines = changeLines(section, changes);
  return (
    <span className="grid min-w-0 gap-1">
      <span>{SECTION_LABEL[section] ?? "Data cabang diubah"}</span>
      {lines.map((l, i) => (
        <span key={i} className="block text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {l.what}{l.note ? ` ${l.note}` : <>: {l.before} <span aria-hidden="true">→</span><span className="sr-only">menjadi</span> <span className="text-foreground">{l.after}</span></>}
        </span>
      ))}
    </span>
  );
}
const pagesOf = (role: string) => new Set([...menuFor(role as Role).flatMap((g) => g.pages), ...BELOW.filter((x) => x.roles.includes(role as Role))].map((x) => x.href));

// The sections of Pengaturan that open on a tab of a branch (../jam, ../ruang).
// On a wide page the cards of these tabs stand in pairs; one form or a short table keeps its reading width.
const BODY: Partial<Record<TabId, "pair" | "fill">> = { profil: "fill", jam: "pair", ruang: "pair" };
const READ_ONLY = new Set<TabId>(["profil", "layanan", "izin"]); // for the manager

function Resource({ name, detail, active, children }: { name: string; detail: string; active: boolean; children: React.ReactNode }) {
  return (
    <li className={ITEM}>
      <div className="grid min-w-0 flex-[1_1_12rem] gap-0.5">
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{name}</span>
          {!active && <StatusBadge tone="neutral">Nonaktif</StatusBadge>}
        </span>
        <span className={`${muted} [overflow-wrap:anywhere]`}>{detail}</span>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div>
    </li>
  );
}

async function Body({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ bagian?: string | string[] }> }) {
  const { id } = await params;
  const { bagian } = await searchParams;
  const p = await loadBranch(id);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Data Cabang" subtitle={ABOUT} />
      <PengaturanRefused object="data cabang" page="/pengaturan/cabang/jam" role={p.role} />
    </main>
  );
  if (p.kind === "not-found") notFound();
  const b = p.branch;
  const tabs = TABS.filter((t) => t.id !== "riwayat" || p.history !== null);
  const tab: TabId = tabs.find((t) => t.id === bagian)?.id ?? "profil";
  const href = (t: TabId) => `/pengaturan/cabang/${b.id}${t === "profil" ? "" : `?bagian=${t}`}`;
  const chosen = p.staff.find((s) => s.id === b.responsibleStaffId);
  const gaps = licenceGaps(b);
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle
        back={{ label: "Data Cabang", href: "/pengaturan/cabang" }}
        title={b.name}
        subtitle={`Cabang · ${b.code} · ${TZ_LABEL[b.timezone]}`}
        status={b.closedAt ? { tone: "neutral", label: "Ditutup" } : b.closesOn ? { tone: "warning", label: `Buka sampai ${dayLabel(b.closesOn)}` } : licenceComplete(b) ? { tone: "success", label: "Data izin lengkap" } : undefined}
      />
      <OpenSection tab={tab} />
      <PengaturanFrame role={p.role as Role} active="data-cabang" body={BODY[tab]}>
        {/* One notice (icon + words) naming what is missing and where it is filled; the UX-2 copy stays verbatim. */}
        {gaps.length > 0 && !b.closedAt && (
          <div role="note" className="flex min-w-0 items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft/55 px-3 py-2 text-sm">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
            <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-4 gap-y-1">
              <p className="m-0 min-w-0 flex-[1_1_16rem] [overflow-wrap:anywhere]">
                <span className="font-semibold text-[var(--warning)]">{b.satusehatOrgId ? "Data izin belum lengkap" : "Cabang belum punya kredensial SATUSEHAT"}</span>
                {`. Belum diisi: ${gaps.join(", ")}. Wajib sebelum layanan klinis berjalan.${p.full ? "" : " Diisi oleh Owner atau Admin Pusat."}`}
              </p>
              {p.full && tab !== "izin" && <Link href={href("izin")} className="-my-2 inline-flex min-h-[var(--target)] items-center py-2 font-semibold text-primary hover:underline">Lengkapi di bagian Izin</Link>}
            </div>
          </div>
        )}
        {p.full && b.responsibleStaffId && (!chosen || chosen.unfit) && <ResponsibleNote name={chosen?.name ?? null} href={tab === "izin" ? null : href("izin")} />}
        <LinkTabs as="nav" label="Bagian cabang" items={tabs.map((t) => ({ label: t.label, href: href(t.id), active: t.id === tab }))} />
        {!p.full && READ_ONLY.has(tab) && <p className={muted}>Bagian ini hanya bisa diubah oleh Owner atau Admin Pusat.</p>}
        {tab !== "izin" && tab !== "riwayat" && <CopyBranchForm ctx={p.ctx} branch={b.id} sources={p.copy} owner={p.role === "owner"} />}
        <Announcer>{cardsOf(tab, p)}</Announcer>
      </PengaturanFrame>
    </main>
  );
}

// branch_changed sections (0058) as words for the Riwayat tab.
const SECTION_LABEL: Record<string, string> = {
  created: "Cabang dibuat", profile: "Profil cabang diubah", hours: "Jam buka diubah", closures: "Libur dan tutup khusus diubah", rooms: "Ruang diubah", devices: "Alat diubah",
  services: "Layanan tersedia diubah", closed: "Cabang ditutup", reopened: "Cabang dibuka lagi",
};
const LOGBOOK_READERS = new Set(["doctor", "nurse", "therapist", "manager", "facility_head", "owner", "admin_pusat", "auditor"]);

export default function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ bagian?: string | string[] }> }) {
  return (
    <Suspense fallback={<LoadingList label="Memuat cabang" />}>
      <Body params={params} searchParams={searchParams} />
    </Suspense>
  );
}
