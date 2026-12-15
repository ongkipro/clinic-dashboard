// Konsol Vendor › Pengajuan Demo (HYG-AUDIT-94, RES2-20): the Ajukan Demo applications from KlinikMu's site, newest first, filtered
// by state (?status=, an unknown one is not found). Platform owner and onboarding only, the menu rule (19 §3): another vendor role
// gets the permission state before any reader runs, and the database refuses and logs it anyway (vendor_console_demo_applications).
// The list carries no contact detail but the name; WhatsApp and email are on the detail page. Applicant text is React text (SEC-21).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { StatusBadge } from "../../../components/ui/status-badge";
import { demoApplications } from "../../../modules/vendor/demo/demo";
import { BRANCH_LABEL, DEMO_STATES, isDemoState, ROLE_LABEL, STATE_LABEL, STATE_TONE } from "../../../modules/vendor/demo/labels";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, mayOpen, PermissionState, RefusedScreen, whenWib } from "../_lib/shell";
import s from "../_lib/console.module.css";

export const metadata: Metadata = { title: "Pengajuan Demo" };

const HREF = "/vendor/pengajuan-demo";
const TITLE = "Pengajuan Demo";
const count = new Intl.NumberFormat("id-ID");

export default async function PengajuanDemoPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const shell = (body: React.ReactNode) => <ConsoleShell user={gate.user} current={HREF}>{body}</ConsoleShell>;
  if (!mayOpen(gate.user.roles, HREF)) return shell(<PermissionState title={TITLE} href={HREF} />);
  const raw = (await searchParams).status;
  if (raw !== undefined && !isDemoState(raw)) notFound();
  const status = raw ?? null;
  const r = await demoApplications(await vendorPool(), gate.caller, status);
  if (!r.ok) throw new Error("vendor_console_demo_applications refused");
  const { rows, counts } = r.data;
  const total = DEMO_STATES.reduce((n, x) => n + (counts[x] ?? 0), 0);
  return shell(
    <div className={s.page}>
      <div className={s.head}>
        <h1 className={s.title}>{TITLE}</h1>
        <p className={s.lead}>Pengajuan demo dari situs KlinikMu. Buka pengajuan untuk melihat kontaknya, mengubah status dan mencatat tindak lanjut.</p>
      </div>
      {total === 0 ? (
        <div className={s.box} role="status">
          <p className={s.boxText}>Belum ada pengajuan demo.</p>
          <p className={s.boxMuted}>Pengajuan muncul di sini setelah calon klinik mengisi formulir Ajukan Demo di situs KlinikMu.</p>
        </div>
      ) : (
        <>
          <LinkTabs
            label="Saring status"
            ariaCurrent="true"
            items={[
              { label: "Semua", href: HREF, active: status === null, count: total },
              ...DEMO_STATES.map((x) => ({ label: STATE_LABEL[x], href: `${HREF}?status=${x}`, active: status === x, count: counts[x] ?? 0 })),
            ]}
          />
          <div className={s.sectionHead}>
            <p className={s.lead}>
              {status ? `${count.format(rows.length)} pengajuan · ${STATE_LABEL[status]}` : `${count.format(total)} pengajuan`}
              {rows.length === 200 ? " (200 terbaru ditampilkan)" : ""}
            </p>
            {status && (
              <Link prefetch={false} className={s.plain} href={HREF}>
                Hapus Filter
              </Link>
            )}
          </div>
          {rows.length === 0 ? (
            <div className={s.box} role="status">
              <p className={s.boxMuted}>Tidak ada pengajuan untuk filter ini.</p>
            </div>
          ) : (
            <>
              <div className={s.tableWrap} role="region" aria-label="Daftar pengajuan demo" tabIndex={0}>
                <table className={s.table}>
                  <caption className="sr-only">Daftar pengajuan demo</caption>
                  <thead>
                    <tr>
                      <th scope="col">Klinik</th>
                      <th scope="col">Kota</th>
                      <th scope="col">Cabang</th>
                      <th scope="col">Kontak</th>
                      <th scope="col">Status</th>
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
                        </th>
                        <td>{a.city}</td>
                        <td>{BRANCH_LABEL[a.branch_band] ?? a.branch_band}</td>
                        <td>
                          {a.contact_name} · {ROLE_LABEL[a.contact_role] ?? a.contact_role}
                        </td>
                        <td>
                          <StatusBadge tone={STATE_TONE[a.state]}>{STATE_LABEL[a.state]}</StatusBadge>
                        </td>
                        <td>{whenWib(a.created_at)}</td>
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
                        <dt>Diajukan</dt>
                        <dd>{whenWib(a.created_at)}</dd>
                      </div>
                    </dl>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </div>,
  );
}
