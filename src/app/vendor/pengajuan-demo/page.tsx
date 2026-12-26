// Konsol Vendor › Pengajuan Demo (HYG-AUDIT-94, RES2-20): the Ajukan Demo applications from KlinikMu's site, what is late first, filtered
// by state (?status=, an unknown one is not found). Platform owner and onboarding only, the menu rule (19 §3): another vendor role
// gets the permission state before any reader runs, and the database refuses and logs it anyway (vendor_console_demo_applications).
// The list carries no contact detail but the name; WhatsApp and email are on the detail page. Applicant text is React text (SEC-21).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PintuKhususScene } from "../_lib/scene";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { StatusBadge } from "../../../components/ui/status-badge";
import { demoApplications } from "../../../modules/vendor/demo/demo";
import { BRANCH_LABEL, DEMO_STATES, isDemoState, KEEP_MONTHS, pastKeep, ROLE_LABEL, STATE_LABEL, STATE_TONE } from "../../../modules/vendor/demo/labels";
import { LINKS, siteOrigin } from "../../klinikmu/_site";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen, WhenCell, whenWib } from "../_lib/shell";
import { dayWords } from "../tenant/tenant-list";
import s from "../_lib/console.module.css";

export const metadata: Metadata = { title: "Pengajuan Demo" };

const HREF = "/vendor/pengajuan-demo";
const TITLE = "Pengajuan Demo";
const wibToday = (now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(now);
// Whom to call first: the date passed, today, new and never called, a later date, then the rest and the closed ones.
type Follow = { state: string; follow_up_on: string | null; created_at: string };
const isClosed = (a: Follow) => a.state === "ditolak" || a.state === "jadi_tenant";
const rank = (a: Follow, today: string) => (isClosed(a) ? 5 : a.follow_up_on ? (a.follow_up_on < today ? 0 : a.follow_up_on === today ? 1 : 3) : a.state === "baru" ? 2 : 4);
const byUrgency = (today: string) => (a: Follow, b: Follow) =>
  rank(a, today) - rank(b, today) || (a.follow_up_on ?? "").localeCompare(b.follow_up_on ?? "") || b.created_at.localeCompare(a.created_at);
function When({ a, today }: { a: Follow & { assigned_to: string | null }; today: string }) {
  if (isClosed(a)) return <span className={s.boxMuted}>Selesai</span>;
  return (
    <div className="grid gap-1">
      {a.follow_up_on ? (
        <span className="flex flex-wrap items-center gap-1.5">
          {dayWords(a.follow_up_on)}
          {a.follow_up_on < today && <StatusBadge tone="danger">Terlambat</StatusBadge>}
          {a.follow_up_on === today && <StatusBadge tone="warning">Hari ini</StatusBadge>}
        </span>
      ) : <span>{a.state === "baru" ? "Belum dihubungi" : "Belum ada tanggal"}</span>}
      <span className={s.boxMuted}>{a.assigned_to ?? "Belum ada yang menangani"}</span>
    </div>
  );
}
// ACCESS-14, 0334: past its keeping time, not cleared and nobody told the applicant yet; a customer follows the contract file.
type Due = { state: string; state_changed_at: string; cleared_at: string | null; told_at: string | null; tell_after: boolean };
const late = (a: Due, now: Date) => a.state !== "jadi_tenant" && !a.cleared_at && !a.told_at && pastKeep(a.state_changed_at, now);
const flag = (a: Due, now: Date) => (a.tell_after ? "Sudah dihapus, kabari orangnya" : late(a, now) ? "Kabari sebelum dihapus" : null);
const Flag = ({ a, now }: { a: Due; now: Date }) => { const f = flag(a, now); return f && <StatusBadge tone="warning">{f}</StatusBadge>; };
const count = new Intl.NumberFormat("id-ID");

export default async function PengajuanDemoPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const shell = (body: React.ReactNode) => <ConsoleShell user={gate.user} current={HREF}>{body}</ConsoleShell>;
  if (!mayOpen(gate.user.roles, HREF)) return shell(<PermissionState title={TITLE} href={HREF} art={<PintuKhususScene />} />);
  const raw = (await searchParams).status;
  if (raw !== undefined && !isDemoState(raw)) notFound();
  const status = raw ?? null;
  const r = await demoApplications(await vendorPool(), gate.caller, status);
  if (!r.ok) throw new Error("vendor_console_demo_applications refused");
  const { counts } = r.data;
  const now = new Date();
  const today = wibToday(now);
  const all = [...r.data.rows].sort(byUrgency(today));
  const rows = all.filter((a) => !a.cleared_at); // a cleared one has nothing to work with: it only stands under "perlu dikabari"
  const site = siteOrigin();
  const tell = all.filter((a) => flag(a, now));
  const total = DEMO_STATES.reduce((n, x) => n + (counts[x] ?? 0), 0);
  return shell(
    <div className={s.page}>
      <PageHead
        href={HREF}
        lead="Calon klinik yang ingin melihat KlinikMu, dari yang paling perlu dihubungi."
        actions={<Link prefetch={false} className={s.primary} href={`${HREF}/baru`}>Catat Pengajuan</Link>}
      />
      {tell.length > 0 && (
        <section className={s.section} aria-labelledby="kabari">
          <h2 id="kabari" className={s.sectionTitle}>{`Orang yang perlu dikabari (${count.format(tell.length)})`}</h2>
          <p className={s.help}>{`Data pengajuan disimpan ${KEEP_MONTHS} bulan sejak status terakhirnya. Tanpa kabar yang dicatat, data tidak dihapus.`}</p>
          <ul className="m-0 grid list-none gap-2 p-0">
            {tell.map((a) => (
              <li key={a.id} className="flex min-w-0 flex-wrap items-center gap-2">
                <Link prefetch={false} className={s.rowLink} href={`${HREF}/${a.id}`}>{a.cleared_at ? `Pengajuan ${whenWib(a.created_at)}` : a.clinic_name}</Link>
                <Flag a={a} now={now} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {total === 0 ? (
        <ListEmpty
          title="Belum ada pengajuan demo."
          action={
            site && (
              <a className={s.plain} href={`${site}${LINKS.demo}`} target="_blank" rel="noopener noreferrer">
                Lihat Formulir Ajukan Demo
              </a>
            )
          }
        >
          Pengajuan masuk sendiri dari formulir Ajukan Demo di situs KlinikMu. Yang datang lewat telepon atau WhatsApp bisa ditulis dengan Catat Pengajuan.
        </ListEmpty>
      ) : (
        <section className={s.section} aria-labelledby="daftar">
          <div className={s.head}>
            <h2 id="daftar" className={s.sectionTitle}>Daftar pengajuan demo</h2>
            <p className={s.help}>
              {status ? `${count.format(rows.length)} pengajuan · ${STATE_LABEL[status]}` : `${count.format(total)} pengajuan`}
              {all.length === 200 ? " (200 terbaru ditampilkan)" : ""}
              {status === null && r.data.cleared > 0 && ` · ${count.format(r.data.cleared)} data dihapus`}
            </p>
          </div>
          <div className={s.sectionHead}>
            <LinkTabs
              label="Saring status"
              ariaCurrent="true"
              items={[
                { label: "Semua", href: HREF, active: status === null, count: total },
                ...DEMO_STATES.map((x) => ({ label: STATE_LABEL[x], href: `${HREF}?status=${x}`, active: status === x, count: counts[x] ?? 0 })),
              ]}
            />
            {status && (
              <Link prefetch={false} className={s.plain} href={HREF}>
                Hapus Filter
              </Link>
            )}
          </div>
          {rows.length === 0 ? (
            <ListEmpty filtered title="Tidak ada pengajuan untuk filter ini." />
          ) : (
            <>
              <div className={s.tableWrap} role="region" aria-label="Daftar pengajuan demo" tabIndex={0}>
                <table className={s.table}>
                  <caption className="sr-only">Daftar pengajuan demo</caption>
                  <thead>
                    <tr>
                      <th scope="col">Klinik</th>
                      <th scope="col">Kontak</th>
                      <th scope="col">Status</th>
                      <th scope="col">Tindak lanjut</th>
                      <th scope="col">Diajukan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((a) => (
                      <tr key={a.id}>
                        <th scope="row">
                          <Link prefetch={false} className={s.rowLink} href={`${HREF}/${a.id}`}>
                            {a.clinic_name}
                          </Link>
                          <p className={s.help}>{a.city}, {BRANCH_LABEL[a.branch_band] ?? a.branch_band}</p>
                        </th>
                        <td>
                          {a.contact_name}
                          <p className={s.help}>{ROLE_LABEL[a.contact_role] ?? a.contact_role}</p>
                        </td>
                        <td className="space-x-1.5 whitespace-nowrap">
                          <StatusBadge tone={STATE_TONE[a.state]}>{STATE_LABEL[a.state]}</StatusBadge>
                          <Flag a={a} now={now} />
                        </td>
                        <td><When a={a} today={today} /></td>
                        <td><WhenCell at={a.created_at} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className={s.cards} aria-label="Daftar pengajuan demo">
                {rows.map((a) => (
                  <li key={a.id} className={s.card}>
                    <div className={s.header}>
                      <p className={s.cardTitle}>
                        <Link prefetch={false} className={s.rowLink} href={`${HREF}/${a.id}`}>
                          {a.clinic_name}
                        </Link>
                      </p>
                      <StatusBadge tone={STATE_TONE[a.state]}>{STATE_LABEL[a.state]}</StatusBadge>
                      <Flag a={a} now={now} />
                    </div>
                    <dl className={s.pairs}>
                      <div>
                        <dt>Kota</dt>
                        <dd>{a.city}</dd>
                      </div>
                      <div>
                        <dt>Cabang</dt>
                        <dd>{BRANCH_LABEL[a.branch_band] ?? a.branch_band}</dd>
                      </div>
                      <div>
                        <dt>Kontak</dt>
                        <dd>
                          {a.contact_name} · {ROLE_LABEL[a.contact_role] ?? a.contact_role}
                        </dd>
                      </div>
                      <div>
                        <dt>Tindak lanjut</dt>
                        <dd className="[&>div]:justify-items-end"><When a={a} today={today} /></dd>
                      </div>
                      <div>
                        <dt>Diajukan</dt>
                        <dd>{whenWib(a.created_at)}</dd>
                      </div>
                    </dl>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
    </div>,
  );
}
