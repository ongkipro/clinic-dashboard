// Tenant list body (UX-40; Hybrid shadcn/ui Admin Console). Pure: rows in, markup out
// (tests render it with a hostile tenant name to prove names are escaped, SEC-21).
// The KPI tiles and the status tabs are links that filter the list by state (?status=), so they are not decoration on a one-row table.
// HYG-AUDIT-11 (G-11, 19 §3 Tenant): monthly fee, go-live date, payment status and health come from vendor_console_tenants (0152).
import Link from "next/link";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { rupiah } from "../tagihan/labels";
import s from "../_lib/console.module.css";

export type Payment = "none" | "paid" | "closed" | "due" | "overdue";
export type Health = "ok" | "warning" | "alert";
export type TenantRow = {
  id: string; state: State; name: string | null; branches: number;
  fee: number; fee_source: "version" | "default"; go_live: string | null; payment: Payment; health: Health;
};
export type State = "provisioning" | "onboarding" | "live" | "suspended" | "exit" | "closed";

// TEN-12 states in Bahasa Indonesia (UI-3: color + symbol + word).
export const STATE: Record<State, { label: string; badgeTone: StatusTone }> = {
  provisioning: { label: "Penyiapan", badgeTone: "neutral" },
  onboarding: { label: "Onboarding", badgeTone: "warning" },
  live: { label: "Aktif", badgeTone: "success" },
  suspended: { label: "Ditangguhkan", badgeTone: "danger" },
  exit: { label: "Proses keluar", badgeTone: "warning" },
  closed: { label: "Ditutup", badgeTone: "neutral" },
};

// The tile filters (?status=): one word per filter, the states each one covers.
export const STATUS_FILTER = {
  aktif: { label: "Aktif", states: ["live"] },
  "belum-aktif": { label: "Belum aktif", states: ["provisioning", "onboarding"] },
  ditangguhkan: { label: "Ditangguhkan", states: ["suspended"] },
  keluar: { label: "Keluar", states: ["exit", "closed"] },
} as const satisfies Record<string, { label: string; states: readonly State[] }>;
export type StatusFilter = keyof typeof STATUS_FILTER;
export const parseStatus = (v: unknown): StatusFilter | null =>
  typeof v === "string" && Object.hasOwn(STATUS_FILTER, v) ? (v as StatusFilter) : null;

// Status bayar (open vendor invoices) and kesehatan (OBS-4, coarse) in Bahasa Indonesia; UI-3 colour + symbol + word.
export const PAYMENT: Record<Payment, { label: string; badgeTone: StatusTone }> = {
  none: { label: "Belum ada tagihan", badgeTone: "neutral" },
  paid: { label: "Lunas", badgeTone: "success" },
  closed: { label: "Dibebaskan / dikreditkan", badgeTone: "neutral" },
  due: { label: "Belum jatuh tempo", badgeTone: "warning" },
  overdue: { label: "Lewat jatuh tempo", badgeTone: "danger" },
};
export const HEALTH: Record<Health, { label: string; badgeTone: StatusTone }> = {
  ok: { label: "Baik", badgeTone: "success" },
  warning: { label: "Perlu dicek", badgeTone: "warning" },
  alert: { label: "Gangguan", badgeTone: "danger" },
};

const NO_NAME = "Belum ada nama badan usaha";
const count = new Intl.NumberFormat("id-ID");
const HREF = "/vendor/tenant";
// go_live is a calendar date (Asia/Jakarta) "YYYY-MM-DD"; shown as "1 Des 2026".
const DAY = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" });
const goLive = (d: string | null) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? DAY.format(new Date(`${d}T00:00:00Z`)) : "Belum");
const fee = (t: TenantRow) => `${rupiah(t.fee)}${t.fee_source === "default" ? " (standar)" : ""}`;
const badge = <K extends string>(map: Record<K, { label: string; badgeTone: StatusTone }>, k: K) =>
  map[k] ? <StatusBadge tone={map[k].badgeTone}>{map[k].label}</StatusBadge> : <span>—</span>;

export function TenantList({ rows, status = null }: { rows: TenantRow[]; status?: StatusFilter | null }) {
  const of = (f: StatusFilter) => rows.filter((r) => (STATUS_FILTER[f].states as readonly State[]).includes(r.state));
  const totalBranches = rows.reduce((acc, r) => acc + r.branches, 0);
  const shown = status ? of(status) : rows;
  const tile = (f: StatusFilter | null, label: string, value: number, sub: string) => (
    <li className={`${s.kpiCard} ${s.kpiCardLink}`}>
      <Link
        prefetch={false}
        className={s.kpiLink}
        href={f ? `${HREF}?status=${f}` : HREF}
        aria-current={status === f ? "true" : undefined}
      >
        <span className={s.kpiLabel}>{label}</span>
        <span className={s.kpiValue}>{count.format(value)}</span>
        <span className={s.kpiSub}>{sub}</span>
      </Link>
    </li>
  );

  if (rows.length === 0) {
    return (
      <div className={s.box} role="status">
        <p className={s.boxMuted}>Belum ada tenant.</p>
      </div>
    );
  }
  return (
    <>
      <ul className={s.kpiGrid} aria-label="Ringkasan tenant">
        {tile(null, "Total Tenant", rows.length, `${count.format(totalBranches)} total cabang`)}
        {tile("aktif", "Aktif", of("aktif").length, "Beroperasi normal")}
        {tile("belum-aktif", "Belum aktif", of("belum-aktif").length, "Penyiapan dan onboarding")}
        {tile("ditangguhkan", "Ditangguhkan", of("ditangguhkan").length, "Akses dibatasi sementara")}
      </ul>
      <LinkTabs
        label="Saring status"
        ariaCurrent="true"
        items={[
          { label: "Semua", href: HREF, active: status === null, count: rows.length },
          ...(Object.keys(STATUS_FILTER) as StatusFilter[]).map((f) => ({
            label: STATUS_FILTER[f].label, href: `${HREF}?status=${f}`, active: status === f, count: of(f).length,
          })),
        ]}
      />
      <div className={s.sectionHead}>
        <p className={s.lead}>
          {status ? `${count.format(shown.length)} dari ${count.format(rows.length)} tenant · ${STATUS_FILTER[status].label}` : `${count.format(rows.length)} tenant`}
        </p>
        {status && (
          <Link prefetch={false} className={s.plain} href={HREF}>
            Hapus Filter
          </Link>
        )}
      </div>
      {shown.length === 0 ? (
        <div className={s.box} role="status">
          <p className={s.boxMuted}>Tidak ada tenant untuk filter ini.</p>
        </div>
      ) : (
        <>
          <div className={s.tableWrap} role="region" aria-label="Daftar tenant" tabIndex={0}>
            <table className={s.table}>
              <caption className="sr-only">Daftar tenant</caption>
              <thead>
                <tr>
                  <th scope="col">Klinik</th>
                  <th scope="col">Status</th>
                  <th scope="col" className={s.num}>
                    Biaya Bulanan
                  </th>
                  <th scope="col" className={s.num}>
                    Cabang
                  </th>
                  <th scope="col">Go-live</th>
                  <th scope="col">Status Bayar</th>
                  <th scope="col">Kesehatan</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((t) => (
                  <tr key={t.id}>
                    <th scope="row">
                      <Link prefetch={false} className={s.rowLink} href={`/vendor/tenant/${t.id}`}>
                        {t.name ?? NO_NAME}
                      </Link>
                    </th>
                    <td>
                      <StatusBadge tone={STATE[t.state].badgeTone}>{STATE[t.state].label}</StatusBadge>
                    </td>
                    <td className={s.num}>{fee(t)}</td>
                    <td className={s.num}>{count.format(t.branches)}</td>
                    <td>{goLive(t.go_live)}</td>
                    <td>{badge(PAYMENT, t.payment)}</td>
                    <td>{badge(HEALTH, t.health)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className={s.cards} aria-label="Daftar tenant">
            {shown.map((t) => (
              <li key={t.id} className={s.card}>
                <p className={s.cardTitle}>
                  <Link prefetch={false} className={s.rowLink} href={`/vendor/tenant/${t.id}`}>
                    {t.name ?? NO_NAME}
                  </Link>
                </p>
                <dl className={s.pairs}>
                  <div>
                    <dt>Status</dt>
                    <dd>
                      <StatusBadge tone={STATE[t.state].badgeTone}>{STATE[t.state].label}</StatusBadge>
                    </dd>
                  </div>
                  <div>
                    <dt>Biaya bulanan</dt>
                    <dd className={s.num}>{fee(t)}</dd>
                  </div>
                  <div>
                    <dt>Cabang</dt>
                    <dd className={s.num}>{count.format(t.branches)}</dd>
                  </div>
                  <div>
                    <dt>Go-live</dt>
                    <dd>{goLive(t.go_live)}</dd>
                  </div>
                  <div>
                    <dt>Status bayar</dt>
                    <dd>{badge(PAYMENT, t.payment)}</dd>
                  </div>
                  <div>
                    <dt>Kesehatan</dt>
                    <dd>{badge(HEALTH, t.health)}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
