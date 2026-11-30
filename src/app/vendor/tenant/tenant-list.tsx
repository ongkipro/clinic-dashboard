// Tenant list body (UX-40; Hybrid shadcn/ui Admin Console). Pure: rows in, markup out
// (tests render it with a hostile tenant name to prove names are escaped, SEC-21).
import Link from "next/link";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import s from "../_lib/console.module.css";

export type TenantRow = { id: string; state: State; name: string | null; branches: number };
export type State = "provisioning" | "onboarding" | "live" | "suspended" | "exit" | "closed";

// TEN-12 states in Bahasa Indonesia (UI-3: color + symbol + word).
export const STATE: Record<State, { label: string; tone: string; badgeTone: StatusTone }> = {
  provisioning: { label: "Penyiapan", tone: s.toneNeutral, badgeTone: "neutral" },
  onboarding: { label: "Onboarding", tone: s.toneWarning, badgeTone: "warning" },
  live: { label: "Aktif", tone: s.toneSuccess, badgeTone: "success" },
  suspended: { label: "Ditangguhkan", tone: s.toneDanger, badgeTone: "danger" },
  exit: { label: "Proses keluar", tone: s.toneWarning, badgeTone: "warning" },
  closed: { label: "Ditutup", tone: s.toneNeutral, badgeTone: "neutral" },
};

const NO_NAME = "Belum ada nama badan usaha";
const count = new Intl.NumberFormat("id-ID");

export function TenantList({ rows }: { rows: TenantRow[] }) {
  const activeCount = rows.filter((r) => r.state === "live").length;
  const onboardingCount = rows.filter((r) => r.state === "onboarding" || r.state === "provisioning").length;
  const suspendedCount = rows.filter((r) => r.state === "suspended").length;
  const totalBranches = rows.reduce((acc, r) => acc + r.branches, 0);

  return (
    <>
      {rows.length === 0 ? (
        <div className={s.box} role="status">
          <p className={s.boxMuted}>Belum ada tenant.</p>
        </div>
      ) : (
        <>
          <ul className={s.kpiGrid} aria-label="Ringkasan tenant">
            <li className={s.kpiCard}>
              <p className={s.kpiLabel}>Total Tenant</p>
              <p className={s.kpiValue}>{count.format(rows.length)}</p>
              <p className={s.kpiSub}>{count.format(totalBranches)} total cabang</p>
            </li>
            <li className={s.kpiCard}>
              <p className={s.kpiLabel}>Aktif</p>
              <p className={s.kpiValue}>{count.format(activeCount)}</p>
              <p className={s.kpiSub}>Beroperasi normal</p>
            </li>
            <li className={s.kpiCard}>
              <p className={s.kpiLabel}>Onboarding / Penyiapan</p>
              <p className={s.kpiValue}>{count.format(onboardingCount)}</p>
              <p className={s.kpiSub}>Menunggu kesiapan live</p>
            </li>
            <li className={s.kpiCard}>
              <p className={s.kpiLabel}>Ditangguhkan</p>
              <p className={s.kpiValue}>{count.format(suspendedCount)}</p>
              <p className={s.kpiSub}>Akses dibatasi sementara</p>
            </li>
          </ul>
          <p className={s.lead}>{count.format(rows.length)} tenant</p>
          <div className={s.tableWrap} role="region" aria-label="Daftar tenant" tabIndex={0}>
            <table className={s.table}>
              <caption className="sr-only">Daftar tenant</caption>
              <thead>
                <tr>
                  <th scope="col">Klinik</th>
                  <th scope="col">Status</th>
                  <th scope="col" className={s.num}>
                    Cabang
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id}>
                    <th scope="row">
                      <Link prefetch={false} className={s.rowLink} href={`/vendor/tenant/${t.id}`}>
                        {t.name ?? NO_NAME}
                      </Link>
                    </th>
                    <td>
                      <StatusBadge tone={STATE[t.state].badgeTone}>{STATE[t.state].label}</StatusBadge>
                    </td>
                    <td className={s.num}>{count.format(t.branches)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className={s.cards} aria-label="Daftar tenant">
            {rows.map((t) => (
              <li key={t.id} className={s.card}>
                <p className={s.cardTitle}>
                  <Link prefetch={false} className={s.rowLink} href={`/vendor/tenant/${t.id}`}>
                    {t.name ?? NO_NAME}
                  </Link>
                </p>
                <dl className={s.cardMeta}>
                  <dt>Status</dt>
                  <dd>
                    <StatusBadge tone={STATE[t.state].badgeTone}>{STATE[t.state].label}</StatusBadge>
                  </dd>
                </dl>
                <dl className={s.cardMeta}>
                  <dt>Cabang</dt>
                  <dd className={s.num}>{count.format(t.branches)}</dd>
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
