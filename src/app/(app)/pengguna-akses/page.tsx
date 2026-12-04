// Pengguna & Akses (PR-91, UX-3 ▸ Akses): read-only permission matrix (07), sessions per
// staff with revoke, duty assignments (IAM-13) and the access change log.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ROLE_LABEL } from "../../../components/shell/nav";
import { PageTitle, Row, RowList } from "../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../components/ui/states";
import { CAPABILITY_LABEL, DUTY_LABEL, type Duty, permissionMatrix } from "../../../modules/org/access/access";
import { loadAccessPage } from "../../../modules/org/staff/page-data";
import { adminMayTouch } from "../../../modules/org/staff/staff";
import { DutyToggle, RevokeSession } from "../staf/forms";

export const metadata: Metadata = { title: "Pengguna & Akses — Clinic Dashboard" };

const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
// Words, not "●/◐" glyphs (the two read alike at text size); "Tugas" is explained under the table.
const CELL = { full: "Penuh", limited: "Terbatas", duty: "Tugas" } as const;
const CELL_TONE = { full: "font-medium text-foreground", limited: "text-[var(--label-2)]", duty: "text-[var(--label-2)]" } as const;
const SHOWN = 5; // staff rows before "Tampilkan semua"

async function Body() {
  const p = await loadAccessPage();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <PermissionState object="pengaturan akses" />;
  const m = permissionMatrix();
  const name = new Map(p.staff.map((s) => [s.staffId, s.name]));
  const branchName = new Map(p.branches.map((b) => [b.id, b.name]));
  const admins = p.staff.filter((s) => s.active && s.roles.some((r) => r.role === "owner" || r.role === "admin_pusat"));
  const active = p.staff.filter((s) => s.active);
  const holders = (Object.keys(DUTY_LABEL) as Duty[]).map((duty) => [duty, p.duties.filter((d) => d.duty === duty).map((d) => name.get(d.staffId) ?? "staf")] as const);
  // Revoke-all stays one tap behind a plain disclosure: the list's loudest element must not be a destructive button.
  const staffRow = (s: (typeof active)[number]) => (
    <Row key={s.staffId} href={`/staf/${s.staffId}`} title={s.name} subtitle={s.roles.map((r) => ROLE_LABEL[r.role]).join(", ")}>
      {s.staffId === p.selfId ? (
        <p className="m-0 text-sm text-muted-foreground">Akun Anda; sesi sendiri diakhiri di Profil &amp; Keamanan.</p>
      ) : !adminMayTouch(p.isOwner ? "owner" : "admin_pusat", s) ? (
        // HYG-AUDIT-49 (3): staff_session_revoke refuses Admin Pusat on these holders (IAM-11), so no control that can only be refused.
        <p className="m-0 text-sm text-muted-foreground">Sesi pemegang peran ini hanya dapat dicabut oleh Owner.</p>
      ) : (
        <details className="relative z-10 justify-self-start text-sm">
          <summary className="inline-flex min-h-[var(--target)] cursor-pointer items-center font-medium text-[var(--danger)]">Cabut sesi…</summary>
          <div className="grid gap-2 pb-1">
            <p className="m-0 text-muted-foreground">Semua perangkat {s.name} keluar pada permintaan berikutnya. Sesi per perangkat ada di halaman staf.</p>
            <RevokeSession staffId={s.staffId} label="Cabut Semua Sesi" ask={`Cabut semua sesi ${s.name}? Semua perangkatnya keluar pada permintaan berikutnya.`} ctx={p.ctx} />
          </div>
        </details>
      )}
    </Row>
  );
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-8">
      <section aria-labelledby="sesi-judul" className="grid gap-3">
        <h2 id="sesi-judul" className="m-0 text-base font-semibold text-foreground">Sesi per staf</h2>
        <p className="m-0 text-[var(--label-2)]">Buka staf untuk melihat perangkatnya, atau cabut semua sesinya sekaligus. Perangkat yang dicabut keluar pada permintaan berikutnya.</p>
        <RowList label="Staf dan sesi">{active.slice(0, SHOWN).map(staffRow)}</RowList>
        {active.length > SHOWN && (
          <details className="grid gap-3">
            <summary className="inline-flex min-h-[var(--target)] cursor-pointer items-center font-semibold text-[var(--tint)]">
              Tampilkan {active.length - SHOWN} staf lainnya
            </summary>
            <RowList label="Staf dan sesi lainnya">{active.slice(SHOWN).map(staffRow)}</RowList>
          </details>
        )}
      </section>

      <section aria-labelledby="tugas-judul" className="grid gap-3">
        <h2 id="tugas-judul" className="m-0 text-base font-semibold text-foreground">Tugas</h2>
        <p className="m-0 text-[var(--label-2)]">Tugas pelindungan data dan admin IT diberikan Owner kepada Owner atau Admin Pusat.</p>
        {/* HYG-AUDIT-49 (3): the menu rows of Privasi are Owner-only (the shell knows roles, not duties); an Admin Pusat holding the
            data-protection duty (07 "Audit log, data requests": AP ◐ if duty) gets the entry here instead of typing the URL. */}
        {!p.isOwner && p.duties.some((d) => d.staffId === p.selfId && d.duty === "data_protection") && (
          <p className="m-0 flex flex-wrap items-center gap-x-4">
            <span>Anda memegang tugas pelindungan data:</span>
            <Link href="/privasi" className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]">Privasi &amp; Persetujuan</Link>
            <Link href="/privasi/permintaan" className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]">Permintaan Data Pasien</Link>
          </p>
        )}
        <dl className="m-0 grid gap-1 text-sm">
          {holders.map(([duty, who]) => (
            <div key={duty} className="flex flex-wrap gap-x-2">
              <dt className="text-[var(--label-2)]">{DUTY_LABEL[duty]}:</dt>
              <dd className="m-0 font-medium [overflow-wrap:anywhere]">{who.length > 0 ? who.join(", ") : "belum ada yang ditugaskan"}</dd>
            </div>
          ))}
        </dl>
        <ul className="m-0 grid list-none gap-0 overflow-hidden rounded-[var(--radius-group)] border border-border bg-card p-0 shadow-xs">
          {admins.map((s) => (
            <li key={s.staffId} className="grid gap-2 border-b border-[var(--separator)] px-4 py-3 last:border-b-0 [border-bottom-width:0.5px]">
              <span className="font-semibold [overflow-wrap:anywhere]">{s.name}</span>
              <div className="flex flex-wrap gap-2">
                {(Object.keys(DUTY_LABEL) as Duty[]).map((duty) => {
                  const assigned = p.duties.some((d) => d.staffId === s.staffId && d.duty === duty);
                  return p.isOwner ? (
                    <DutyToggle key={duty} staffId={s.staffId} name={s.name} duty={duty} assigned={assigned} label={DUTY_LABEL[duty]} ctx={p.ctx} />
                  ) : (
                    <span key={duty} className="text-[0.88rem] text-[var(--label-2)]">{DUTY_LABEL[duty]}: {assigned ? "ya" : "tidak"}</span>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="log-judul" className="grid gap-3">
        <h2 id="log-judul" className="m-0 text-base font-semibold text-foreground">Log perubahan akses</h2>
        {p.log.length === 0 ? (
          <p role="status" className="m-0 text-sm text-muted-foreground">Belum ada perubahan akses. Perubahan peran, tugas dan pencabutan sesi tercatat di sini.</p>
        ) : (
          <ol className="m-0 grid list-none gap-0 overflow-hidden rounded-[var(--radius-group)] border border-border bg-card p-0 shadow-xs">
            {p.log.map((l, i) => (
              <li key={i} className="grid gap-0.5 border-b border-[var(--separator)] px-4 py-3 last:border-b-0 [border-bottom-width:0.5px]">
                <span className="font-semibold">{l.label}</span>
                <span className="text-[0.88rem] text-[var(--label-2)] [overflow-wrap:anywhere]">
                  {fmt.format(l.at)} · oleh {l.staffId ? (name.get(l.staffId) ?? "staf") : "sistem"}
                  {l.actingRole ? ` sebagai ${ROLE_LABEL[l.actingRole as keyof typeof ROLE_LABEL] ?? l.actingRole}` : ""}
                  {l.targetStaffId && name.get(l.targetStaffId) ? ` · ${name.get(l.targetStaffId)}` : ""}
                  {l.role ? ` · ${ROLE_LABEL[l.role as keyof typeof ROLE_LABEL] ?? l.role}` : ""}
                  {l.branchId ? ` · ${branchName.get(l.branchId) ?? "cabang"}` : ""}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section aria-labelledby="matriks-judul" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
        <h2 id="matriks-judul" className="m-0 text-base font-semibold text-foreground">Matriks hak akses</h2>
        <p className="m-0 text-[var(--label-2)]">
          Hanya baca. Penuh · Terbatas · Tugas = hanya bila Owner memberi tugas kepadanya · – tidak ada. BC = Beauty Consultant.
          <span className="hidden min-[820px]:inline"> Geser tabel ke samping untuk melihat semua {m.roles.length} peran.</span>
        </p>
        {/* Compact: one disclosure per role, its capabilities in words (the 16-column table fits two roles on a phone). */}
        <div className="grid gap-2 min-[820px]:hidden">
          {m.roles.map((r) => (
            <details key={r} className="rounded-[var(--radius-group)] border border-border bg-card shadow-xs">
              <summary className="flex min-h-[var(--target)] cursor-pointer items-center px-4 font-medium">{ROLE_LABEL[r]}</summary>
              <ul className="m-0 grid list-none gap-0 border-t border-[var(--separator)] p-0 [border-top-width:0.5px]">
                {m.capabilities.map((c) => {
                  const v = m.cells[c][r];
                  return (
                    <li key={c} className="flex min-w-0 items-baseline justify-between gap-3 border-b border-[var(--separator)] px-4 py-2 text-sm last:border-b-0 [border-bottom-width:0.5px]">
                      <span className="min-w-0 [overflow-wrap:anywhere]">{CAPABILITY_LABEL[c] ?? c}</span>
                      <span className={`shrink-0 ${v ? CELL_TONE[v] : "text-muted-foreground"}`}>{v ? CELL[v] : "–"}</span>
                    </li>
                  );
                })}
              </ul>
            </details>
          ))}
        </div>
        <div tabIndex={0} role="region" aria-label="Matriks hak akses per peran" className="relative hidden w-full max-w-full min-[820px]:block min-w-0 overflow-x-auto rounded-[var(--radius-group)] border border-border bg-card focus-visible:outline focus-visible:outline-3 focus-visible:outline-[var(--tint)] shadow-xs">
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">Hak akses per peran</caption>
            <thead>
              <tr className="h-10 border-b border-border bg-muted/45 text-xs font-semibold text-muted-foreground">
                <th scope="col" className="sticky left-0 min-w-56 bg-card px-3 py-2 font-semibold">Kemampuan</th>
                {m.roles.map((r) => (
                  <th key={r} scope="col" className="px-2.5 py-2 font-semibold whitespace-nowrap">{ROLE_LABEL[r]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {m.capabilities.map((c) => (
                <tr key={c} className="border-b border-border transition-colors hover:bg-muted/35 last:border-b-0">
                  <th scope="row" className="sticky left-0 bg-card px-3 py-2.5 font-normal">{CAPABILITY_LABEL[c] ?? c}</th>
                  {m.roles.map((r) => {
                    const v = m.cells[c][r];
                    return (
                      <td key={r} className={`px-2.5 py-2.5 text-center whitespace-nowrap ${v ? CELL_TONE[v] : "text-muted-foreground"}`}>
                        {v ? CELL[v] : <><span aria-hidden="true">–</span><span className="sr-only">tidak ada</span></>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export default function AccessPage() {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Pengguna & Akses" />
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body />
      </Suspense>
    </main>
  );
}
