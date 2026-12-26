// Pengguna & Akses (PR-91, UX-3 ▸ Akses): read-only permission matrix (07), sessions per
// staff with revoke, duty assignments (IAM-13) and the access change log; one part at a time (?bagian=).
import { cn } from "cn";
import { History, MonitorSmartphone, ShieldCheck, Table2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../auth/policy";
import { ROLE_LABEL } from "../../../components/shell/nav";
import { type DataColumn, DataTable, Pager, pageOf } from "../../../components/templates/data-table";
import { PersonCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { SettingsFrame } from "../../../components/templates/settings-frame";
import { PageTitle, RowList } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "../../../components/ui/card";
import { Disclosure } from "../../../components/ui/disclosure";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { EmptyState, LoadingList, PermissionState } from "../../../components/ui/states";
import { CAPABILITY_LABEL, DUTY_LABEL, DUTY_OPENS, type Duty, permissionMatrix } from "../../../modules/org/access/access";
import { loadAccessPage } from "../../../modules/org/staff/page-data";
import { adminMayTouch } from "../../../modules/org/staff/staff";
import { DutyToggle, RevokeSession } from "../staf/forms";
import { bracketRole } from "../staf/roles";
import { OwnerGrants } from "./owner-grants";

export const metadata: Metadata = { title: "Pengguna & Akses" };

const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
const dayFmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" });
// Words, not "●/◐" glyphs (the two read alike at text size); "Tugas" is explained under the table.
const CELL = { full: "Penuh", limited: "Terbatas", duty: "Tugas" } as const;
const CELL_TONE = { full: "font-medium text-foreground", limited: "text-muted-foreground", duty: "text-muted-foreground" } as const;
const SHOWN = 5; // staff rows before "Tampilkan semua"
const LOG_LIMIT = 50; // accessLog(db, 50) in modules/org/staff/page-data.ts
const PARTS = [
  ["sesi", "Sesi", <MonitorSmartphone key="i" aria-hidden="true" />], ["tugas", "Tugas", <ShieldCheck key="i" aria-hidden="true" />],
  ["riwayat", "Riwayat", <History key="i" aria-hidden="true" />], ["matriks", "Matriks", <Table2 key="i" aria-hidden="true" />],
] as const;
// The roles of the matrix table: a few side by side (?peran=owner,manager); all of them never fit.
const MAX_ROLES = 5;
const FIRST_ROLES: Role[] = ["owner", "manager", "fo_cashier", "doctor", "nurse"];
type SP = Record<string, string | string[] | undefined>;
const lead = "m-0 text-sm text-muted-foreground";
const btn = cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline");

async function Body({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const part = PARTS.find(([k]) => k === sp.bagian)?.[0] ?? "sesi";
  const p = await loadAccessPage();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <PermissionState object="pengaturan akses" page="/pengguna-akses" />;
  const m = permissionMatrix();
  const name = new Map(p.staff.map((s) => [s.staffId, s.name]));
  const branchName = new Map(p.branches.map((b) => [b.id, b.name]));
  const admins = p.staff.filter((s) => s.active && s.roles.some((r) => r.role === "owner" || r.role === "admin_pusat"));
  const active = p.staff.filter((s) => s.active);
  const holders = (Object.keys(DUTY_LABEL) as Duty[]).map((duty) => [duty, p.duties.filter((d) => d.duty === duty).map((d) => name.get(d.staffId) ?? "staf")] as const);
  // Revoke-all is a quiet button that asks first: the list's loudest element must not be a destructive one.
  type Person = (typeof active)[number];
  // 25 rows a page; Sesi is the only part without its name in the address
  const people = pageOf(active, sp.hal, 25), log = pageOf(p.log, sp.hal, 25);
  const pager = (x: { text?: string; current: number; count: number }) => <Pager text={x.text} pages={{ current: x.current, count: x.count, href: (n) => `/pengguna-akses?${new URLSearchParams({ ...(part === "sesi" ? {} : { bagian: part }), hal: String(n) })}` }} />;
  // HYG-AUDIT-49 (3): staff_session_revoke refuses Admin Pusat on some holders (IAM-11), so no control that can only be refused.
  const whyNot = (s: Person) => (s.staffId === p.selfId ? "Akun Anda, diatur di Profil & Keamanan."
    : !adminMayTouch(p.isOwner ? "owner" : "admin_pusat", s) ? "Sesi pemegang peran ini hanya dapat dicabut oleh Owner." : undefined);
  const revoke = (s: Person) => <RevokeSession quiet staffId={s.staffId} label="Cabut Semua Sesi" ask={`Cabut semua sesi ${s.name}? Semua perangkatnya keluar begitu halaman berikutnya dibuka. Sesi per perangkat ada di halaman staf.`} ctx={p.ctx} />;
  const signedIn = (s: Person) => { const n = p.sessions.get(s.staffId); return n === undefined ? "Hanya dilihat Owner" : n === 0 ? "Tidak" : `${n} perangkat`; };
  const rolesOf = (s: Person) => s.roles.map((r) => ROLE_LABEL[r.role]).join(", ");
  const staffColumns: [DataColumn<Person>, ...DataColumn<Person>[]] = [
    { id: "nama", label: "Nama", cell: (s) => <PersonCell name={s.name} staffId={s.staffId} role={bracketRole(s.roles)} href={`/staf/${s.staffId}`} /> },
    { id: "peran", label: "Peran", cell: (s) => rolesOf(s) || "Tanpa peran", off: (s) => s.roles.length === 0 },
    { id: "sesi", label: "Sedang masuk", cell: signedIn, off: (s) => !p.sessions.get(s.staffId) },
    { id: "aksi", label: "Aksi", off: (s) => whyNot(s) !== undefined || !p.sessions.get(s.staffId), cell: (s) => (s.staffId === p.selfId
      ? <Link href="/saya/keamanan" className="inline-flex min-h-[var(--target)] items-center font-medium text-primary underline-offset-2 hover:underline">Buka Profil &amp; Keamanan</Link> : whyNot(s) ?? (p.sessions.get(s.staffId) ? revoke(s) : "Tidak perlu dicabut")) },
  ];
  const staffRow = (s: Person) => {
    const why = whyNot(s);
    return (
      <WorkRow key={s.staffId} person staffId={s.staffId} name={s.name} role={bracketRole(s.roles)} href={`/staf/${s.staffId}`}
        detail={[rolesOf(s), why ?? (p.sessions.get(s.staffId) ? `Sedang masuk di ${signedIn(s)}` : "Tidak sedang masuk")].filter(Boolean).join(" · ")}
        more={!why && !!p.sessions.get(s.staffId) && <RevokeSession quiet staffId={s.staffId} label="Cabut Semua Sesi" ask={`Cabut semua sesi ${s.name}? Semua perangkatnya keluar begitu halaman berikutnya dibuka. Sesi per perangkat ada di halaman staf.`} ctx={p.ctx} />} />
    );
  };
  const picked = [...new Set((typeof sp.peran === "string" ? sp.peran.split(",") : FIRST_ROLES).filter((r): r is Role => (m.roles as readonly string[]).includes(r)))].slice(0, MAX_ROLES);
  const roles = picked.length > 0 ? picked : FIRST_ROLES;
  // a chosen role goes out (the last one stays); a new one comes in, in place of the one chosen first when the table is full
  const toggled = (r: Role) => (roles.includes(r) ? (roles.length > 1 ? roles.filter((x) => x !== r) : roles) : [...roles, r].slice(-MAX_ROLES));
  type Log = (typeof p.log)[number];
  const by = (l: Log) => `${l.staffId ? (name.get(l.staffId) ?? "Staf") : "Sistem"}${l.actingRole ? ` sebagai ${ROLE_LABEL[l.actingRole as Role] ?? "peran lain"}` : ""}`;
  const target = (l: Log) => (l.targetStaffId && name.get(l.targetStaffId)) || l.invited?.name || "";
  const roleName = (r: string) => ROLE_LABEL[r as Role] ?? "Peran lain";
  const scope = (l: Log) => (l.invited ? [...l.invited.roles.map(roleName), ...l.invited.branchIds.map((b) => branchName.get(b) ?? "cabang lain")]
    : [l.role && roleName(l.role), l.branchId && (branchName.get(l.branchId) ?? "cabang")]).filter(Boolean).join(", ");
  const logColumns: [DataColumn<Log>, ...DataColumn<Log>[]] = [
    { id: "perubahan", label: "Perubahan", cell: (l) => l.label },
    { id: "staf", label: "Staf", cell: (l) => target(l) || "Tidak tercatat", off: (l) => !target(l) },
    { id: "lingkup", label: "Peran atau cabang", cell: (l) => scope(l) || "Tidak ada", off: (l) => !scope(l) },
    { id: "oleh", label: "Oleh", cell: by },
    { id: "waktu", label: "Waktu", cell: (l) => `${fmt.format(l.at)} WIB` },
  ];
  const matrixColumns: [DataColumn<string>, ...DataColumn<string>[]] = [
    { id: "kemampuan", label: "Kemampuan", cell: (c) => CAPABILITY_LABEL[c] ?? c },
    ...roles.map((r): DataColumn<string> => ({ id: r, label: ROLE_LABEL[r], cell: (c) => { const v = m.cells[c][r]; return <span className={`whitespace-nowrap ${v ? CELL_TONE[v] : ""}`}>{v ? CELL[v] : "Tidak ada"}</span>; }, off: (c) => !m.cells[c][r] })),
  ];
  return (
    <SettingsFrame label="Bagian" body={part === "tugas" ? undefined : "fill"} items={PARTS.map(([k, label, icon]) => ({ label, icon, href: k === "sesi" ? "/pengguna-akses" : `/pengguna-akses?bagian=${k}`, active: k === part }))}>
      {/* HYG-AUDIT-49 (3): the menu rows of Privasi are Owner-only (the shell knows roles, not duties); an Admin Pusat holding the
          data-protection duty (07 "Audit log, data requests": AP ◐ if duty) gets the entry here instead of typing the URL. */}
      {!p.isOwner && p.duties.some((d) => d.staffId === p.selfId && d.duty === "data_protection") && (
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
          <span className="mr-2">Anda memegang tugas pelindungan data:</span>
          <Link href="/privasi" className={btn}>Privasi &amp; Persetujuan</Link>
          <Link href="/privasi/permintaan" className={btn}>Permintaan Data</Link>
        </div>
      )}
      {!p.isOwner && p.duties.some((d) => d.staffId === p.selfId && d.duty === "it_admin") && (
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
          <span className="mr-2">Anda memegang tugas Admin IT:</span>
          <Link href="/satusehat" className={btn}>SATUSEHAT</Link>
        </div>
      )}

      {/* Kept for the Owner on this part also when nothing waits, so the answer to Batalkan stays; without either it renders nothing. */}
      {p.isOwner && part === "sesi" && <OwnerGrants ctx={p.ctx} grants={p.ownerGrants.map((g) => ({ requestId: g.requestId, name: g.staffName, asked: dayFmt.format(g.at), until: dayFmt.format(new Date(g.at.getTime() + 14 * 86_400_000)) }))} />}
      {part === "sesi" && (
        <Part id="sesi-judul" title="Sesi per staf" lead="Buka staf untuk melihat perangkatnya, atau cabut semua sesinya sekaligus.">
          {/* Wide: everyone in one table. Narrow: the first few, the rest behind a button. */}
          <div className="@container min-w-0">
            <div className="hidden min-w-0 @min-[48em]:block"><DataTable caption="Staf dan sesi" columns={staffColumns} rows={people.rows} rowKey={(s) => s.staffId} from="48em" /></div>
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @min-[48em]:hidden">
              <RowList label="Staf dan sesi">{people.rows.slice(0, SHOWN).map(staffRow)}</RowList>
              {people.rows.length > SHOWN && (
                <Disclosure summary={`Tampilkan ${people.rows.length - SHOWN} staf lainnya`}>
                  <RowList label="Staf dan sesi lainnya">{people.rows.slice(SHOWN).map(staffRow)}</RowList>
                </Disclosure>
              )}
            </div>
          </div>
          {pager(people)}
        </Part>
      )}

      {part === "tugas" && (
        <Part id="tugas-judul" title="Tugas" lead="Owner memberi tugas pelindungan data dan admin IT kepada Owner atau Admin Pusat.">
          <dl className="m-0 grid gap-3 text-sm">
            {holders.map(([duty, who]) => (
              <div key={duty} className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">{DUTY_LABEL[duty]}:</dt>
                <dd className="m-0 font-medium [overflow-wrap:anywhere]">{who.length > 0 ? who.join(", ") : "belum ada yang ditugaskan"}</dd>
                <dd className="m-0 basis-full text-muted-foreground [overflow-wrap:anywhere]">{DUTY_OPENS[duty]}</dd>
              </div>
            ))}
          </dl>
          <RowList label="Pemegang tugas">
            {admins.map((s) => {
              const has = (duty: Duty) => p.duties.some((d) => d.staffId === s.staffId && d.duty === duty);
              const duties = Object.keys(DUTY_LABEL) as Duty[];
              return (
                <WorkRow key={s.staffId} person staffId={s.staffId} name={s.name} role={bracketRole(s.roles)} href={`/staf/${s.staffId}`}
                  detail={[s.roles.map((r) => ROLE_LABEL[r.role]).join(", "), ...(p.isOwner ? [] : duties.map((d) => `${DUTY_LABEL[d]}: ${has(d) ? "ya" : "tidak"}`))].join(" · ")}
                  next={p.isOwner && duties.map((d) => <DutyToggle key={d} staffId={s.staffId} name={s.name} duty={d} assigned={has(d)} label={DUTY_LABEL[d]} ctx={p.ctx} />)} />
              );
            })}
          </RowList>
        </Part>
      )}

      {part === "riwayat" && (
        <Part id="log-judul" title="Log perubahan akses" lead="Perubahan peran, tugas, undangan dan pencabutan sesi, terbaru dulu.">
          {/* audit_events_read: of the two roles of this page only the Owner reads the trail, so an empty answer to Admin Pusat is not "nothing changed" */}
          {p.log.length === 0 ? <div className="[&>*]:border-0"><EmptyState message={p.isOwner ? "Belum ada perubahan akses." : "Riwayat ini hanya bisa dibaca Owner dan Auditor. Minta Owner membukanya bila Anda perlu."} /></div> : (
            <TableOrRows label="Log perubahan akses" columns={logColumns} rows={log.rows} rowKey={(l) => String(p.log.indexOf(l))}
              row={(l) => (
                <li key={p.log.indexOf(l)} className="grid gap-0.5 px-[16px] py-3">
                  <span className="text-sm font-medium [overflow-wrap:anywhere]">{[l.label, target(l)].filter(Boolean).join(": ")}</span>
                  <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{[scope(l), `oleh ${by(l)}`, `${fmt.format(l.at)} WIB`].filter(Boolean).join(" · ")}</span>
                </li>
              )} />
          )}
          {pager(log)}
          {p.log.length >= LOG_LIMIT && <p className={lead}>{`Menampilkan ${LOG_LIMIT} perubahan terbaru.`}</p>}
        </Part>
      )}

      {part === "matriks" && (
        <Part id="matriks-judul" title="Matriks hak akses" lead="Hanya untuk dibaca. Terbatas berarti sebagian saja. Tugas berarti hanya bila Owner memberi tugas itu.">
          <div className="@container min-w-0">
            {/* Narrow: one disclosure per role, its capabilities in words. Wide: a few chosen roles side by side. */}
            <div className="grid divide-y divide-border rounded-[var(--radius-group)] border border-border @min-[48em]:hidden">
              {m.roles.map((r) => (
                <Disclosure key={r} summary={<span className="text-foreground">{ROLE_LABEL[r]}</span>} className="px-3 py-1">
                  <ul className="-mx-3 my-0 grid list-none divide-y divide-border border-t border-border p-0">
                    {m.capabilities.map((c) => {
                      const v = m.cells[c][r];
                      return (
                        <li key={c} className="flex min-w-0 items-baseline justify-between gap-3 px-4 py-2 text-sm">
                          <span className="min-w-0 [overflow-wrap:anywhere]">{CAPABILITY_LABEL[c] ?? c}</span>
                          <span className={`shrink-0 ${v ? CELL_TONE[v] : "text-muted-foreground"}`}>{v ? CELL[v] : "Tidak ada"}</span>
                        </li>
                      );
                    })}
                  </ul>
                </Disclosure>
              ))}
            </div>
            <div className="hidden min-w-0 gap-4 @min-[48em]:grid">
              <p className={lead}>{`Pilih sampai ${MAX_ROLES} peran untuk dibandingkan. Bila sudah ${MAX_ROLES}, peran baru menggantikan yang paling dulu dipilih.`}</p>
              <LinkTabs as="div" label="Peran di tabel" variant="pills" ariaCurrent="true" items={m.roles.map((r) => ({ label: ROLE_LABEL[r], href: `/pengguna-akses?bagian=matriks&peran=${toggled(r).join(",")}`, active: roles.includes(r) }))} />
              <DataTable caption="Hak akses per peran" columns={matrixColumns} rows={m.capabilities} rowKey={(c) => c} />
            </div>
          </div>
        </Part>
      )}
    </SettingsFrame>
  );
}

// One part: a card with its title and one line, as the cards of Volum's settings.
function Part({ id, title, lead: line, children }: { id: string; title: string; lead: string; children: React.ReactNode }) {
  return (
    <Card role="region" aria-labelledby={id}>
      <CardHeader>
        <h2 id={id} className="m-0 text-base font-semibold text-foreground">{title}</h2>
        <CardDescription>{line}</CardDescription>
      </CardHeader>
      <CardContent className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">{children}</CardContent>
    </Card>
  );
}

export default function AccessPage({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Pengguna & Akses" subtitle="Siapa yang sedang masuk dan apa yang boleh dibuka tiap peran." />
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
