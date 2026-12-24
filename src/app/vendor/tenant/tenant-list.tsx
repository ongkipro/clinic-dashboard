// Tenant list body (UX-40; Hybrid shadcn/ui Admin Console). Pure: rows in, markup out
// (tests render it with a hostile tenant name to prove names are escaped, SEC-21).
// The status tabs carry the counts and filter the list by state (?status=); no KPI tiles repeat them.
// HYG-AUDIT-11 (G-11, 19 §3 Tenant): monthly fee, go-live date, payment status and health come from vendor_console_tenants (0152).
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { rupiah } from "../tagihan/labels";
import { ListEmpty } from "../_lib/shell";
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

// The tab filters (?status=): one word per filter, the states each one covers.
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
  map[k] ? <StatusBadge tone={map[k].badgeTone}>{map[k].label}</StatusBadge> : <span>Tidak diketahui</span>;
// A tone that needs a look opens Kesehatan Platform, for a role that may open it.
const health = (t: TenantRow, linked: boolean) =>
  linked && t.health !== "ok" ? (
    <Link prefetch={false} className={s.rowLink} href="/vendor/kesehatan">
      {badge(HEALTH, t.health)}
      <span className="sr-only">(buka Kesehatan Platform)</span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
    </Link>
  ) : (
    badge(HEALTH, t.health)
  );

export function TenantList({ rows, status = null, healthLink = false }: { rows: TenantRow[]; status?: StatusFilter | null; healthLink?: boolean }) {
  const of = (f: StatusFilter) => rows.filter((r) => (STATUS_FILTER[f].states as readonly State[]).includes(r.state));
  const totalBranches = rows.reduce((acc, r) => acc + r.branches, 0);
  const shown = status ? of(status) : rows;

  if (rows.length === 0) {
    return (
      <ListEmpty title="Belum ada klinik.">Klinik tampil di sini setelah ditambahkan.</ListEmpty>
    );
  }
  return (
    <section className={s.section} aria-labelledby="daftar">
      <div className={s.head}>
        <h2 id="daftar" className={s.sectionTitle}>Daftar klinik</h2>
        <p className={s.help}>
          {status ? `${count.format(shown.length)} dari ${count.format(rows.length)} klinik · ${STATUS_FILTER[status].label}` : `${count.format(rows.length)} klinik, ${count.format(totalBranches)} cabang`}
        </p>
      </div>
      <div className={s.sectionHead}>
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
        {status && (
          <Link prefetch={false} className={s.plain} href={HREF}>
            Hapus Filter
          </Link>
        )}
      </div>
      {shown.length === 0 ? (
        <ListEmpty filtered title="Tidak ada klinik untuk filter ini." />
      ) : (
        <>
          <div className={s.tableWrap} role="region" aria-label="Daftar klinik" tabIndex={0}>
            <table className={`${s.table} [&_:is(th,td)]:px-2!`}>
              <caption className="sr-only">Daftar klinik</caption>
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
                  <th scope="col">Mulai Beroperasi</th>
                  <th scope="col">Status Bayar</th>
                  <th scope="col">Kesehatan</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((t) => (
                  <tr key={t.id}>
                    <th scope="row" className="min-w-40">
                      <Link prefetch={false} className={s.rowLink} href={`/vendor/tenant/${t.id}`}>
                        {t.name ?? NO_NAME}
                      </Link>
                    </th>
                    <td>
                      <StatusBadge tone={STATE[t.state].badgeTone}>{STATE[t.state].label}</StatusBadge>
                    </td>
                    <td className={`${s.num} whitespace-nowrap`}>
                      {rupiah(t.fee)}
                      {t.fee_source === "default" && <p className={s.help}>standar</p>}
                    </td>
                    <td className={s.num}>{count.format(t.branches)}</td>
                    <td className="whitespace-nowrap">{goLive(t.go_live)}</td>
                    <td>{badge(PAYMENT, t.payment)}</td>
                    <td className="whitespace-nowrap">{health(t, healthLink)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className={s.cards} aria-label="Daftar klinik">
            {shown.map((t) => (
              <li key={t.id} className={s.card}>
                <div className={`${s.rowHead} items-center!`}>
                  <Link prefetch={false} className={s.rowLink} href={`/vendor/tenant/${t.id}`}>
                    {t.name ?? NO_NAME}
                  </Link>
                  <div className="shrink-0">
                    <StatusBadge tone={STATE[t.state].badgeTone}>{STATE[t.state].label}</StatusBadge>
                  </div>
                </div>
                <dl className={s.pairs}>
                  <div>
                    <dt>Biaya bulanan</dt>
                    <dd className={s.num}>{fee(t)}</dd>
                  </div>
                  <div>
                    <dt>Cabang</dt>
                    <dd className={s.num}>{count.format(t.branches)}</dd>
                  </div>
                  <div>
                    <dt>Mulai Beroperasi</dt>
                    <dd>{goLive(t.go_live)}</dd>
                  </div>
                  <div>
                    <dt>Status bayar</dt>
                    <dd>{badge(PAYMENT, t.payment)}</dd>
                  </div>
                  <div>
                    <dt>Kesehatan</dt>
                    <dd>{health(t, healthLink)}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
