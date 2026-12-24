// Klinik, the list (UX-40): status, why a clinic needs a look (0402: the reason with its count and age, never only the word), how far its
// preparation is and whose turn it is, on how many days it was used, and the bill for the roles of Tagihan Server. Pure: rows in, markup
// out (tests render it with a hostile clinic name to prove names are escaped, SEC-21). Tabs and search live in the address.
import { ChevronRight, Search } from "lucide-react";
import Link from "next/link";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { type ClinicStage, HEALTH, type HealthReason, reasonWords, stageView, STILL_DAYS } from "../../../modules/vendor/tenants/health";
import { rupiah } from "../tagihan/labels";
import { ListEmpty } from "../_lib/shell";
import s from "../_lib/console.module.css";

export { HEALTH };
export type Payment = "none" | "paid" | "closed" | "due" | "overdue";
export type Health = "ok" | "warning" | "alert";
export type TenantRow = {
  id: string; state: State; name: string | null; branches: number;
  // null for a role that does not open Tagihan Server (0402)
  fee: number | null; fee_source: "version" | "default" | null; payment: Payment | null;
  go_live: string | null; health: Health; health_reasons: HealthReason[]; stage: ClinicStage | null; used_days_7: number; created_at: string; branch_code: string | null;
};
export type State = "provisioning" | "onboarding" | "live" | "suspended" | "exit" | "closed";

// TEN-12 states in Bahasa Indonesia (UI-3: color + symbol + word).
export const STATE: Record<State, { label: string; badgeTone: StatusTone }> = {
  provisioning: { label: "Baru", badgeTone: "neutral" },
  onboarding: { label: "Penyiapan", badgeTone: "warning" },
  live: { label: "Aktif", badgeTone: "success" },
  suspended: { label: "Ditangguhkan", badgeTone: "danger" },
  exit: { label: "Proses keluar", badgeTone: "warning" },
  closed: { label: "Ditutup", badgeTone: "neutral" },
};

// The tab filters (?status=): one word per filter. "Perlu dicek" goes across the states: trouble, or preparation without a change for days.
export const needsLook = (r: Pick<TenantRow, "state" | "health" | "stage">): boolean =>
  (r.state !== "closed" && r.health !== "ok") || (r.stage !== null && r.stage.still_days > STILL_DAYS);
export const STATUS_FILTER = {
  aktif: { label: "Aktif", of: (r) => r.state === "live" },
  "belum-aktif": { label: "Belum aktif", of: (r) => r.state === "provisioning" || r.state === "onboarding" },
  "perlu-dicek": { label: "Perlu dicek", of: needsLook },
  ditangguhkan: { label: "Ditangguhkan", of: (r) => r.state === "suspended" },
  keluar: { label: "Keluar", of: (r) => r.state === "exit" || r.state === "closed" },
} as const satisfies Record<string, { label: string; of: (r: TenantRow) => boolean }>;
export type StatusFilter = keyof typeof STATUS_FILTER;
export const parseStatus = (v: unknown): StatusFilter | null =>
  typeof v === "string" && Object.hasOwn(STATUS_FILTER, v) ? (v as StatusFilter) : null;
export const parseSearch = (v: unknown): string => (typeof v === "string" ? v.trim().slice(0, 80) : "");

export const PAYMENT: Record<Payment, { label: string; badgeTone: StatusTone }> = {
  none: { label: "Belum ada tagihan", badgeTone: "neutral" },
  paid: { label: "Lunas", badgeTone: "success" },
  closed: { label: "Dibebaskan / dikreditkan", badgeTone: "neutral" },
  due: { label: "Belum jatuh tempo", badgeTone: "warning" },
  overdue: { label: "Lewat jatuh tempo", badgeTone: "danger" },
};

export const NO_NAME = "Belum ada nama badan usaha";
const count = new Intl.NumberFormat("id-ID");
const HREF = "/vendor/tenant";
const DAY = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" });
const WIB_DAY = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" });
/** A calendar date "YYYY-MM-DD" as "1 Des 2026". */
export const dayWords = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? DAY.format(new Date(`${d}T00:00:00Z`)) : d);
export const wibDay = (iso: string) => WIB_DAY.format(new Date(iso));
export const usedWords = (n: number) => (n === 0 ? "Tidak dipakai 7 hari ini" : `Dipakai ${n} dari 7 hari terakhir`);

const lineOf = (t: TenantRow) =>
  [`${count.format(t.branches)} cabang`, t.go_live ? `beroperasi sejak ${dayWords(t.go_live)}` : null].filter(Boolean).join(" · ");

/** The state of things in words: the reasons of trouble, at most two, or the step of the preparation. */
function Condition({ t, linked }: { t: TenantRow; linked: boolean }) {
  if (t.stage) {
    const v = stageView(t.stage);
    return (
      <div className="grid gap-1">
        <span><StatusBadge tone={v.tone}>{v.word}</StatusBadge></span>
        <p className={s.boxMuted}>
          {v.total !== null ? `${v.done} dari ${v.total} selesai. ` : ""}Menunggu {v.turn}: {v.next}
        </p>
        {t.stage.still_days > STILL_DAYS && <p className={s.boxText}>Tidak ada perubahan {count.format(t.stage.still_days)} hari</p>}
      </div>
    );
  }
  if (t.state === "closed") return <span className={s.boxMuted}>Akses sudah ditutup</span>;
  const more = t.health_reasons.length - 2;
  return (
    <div className="grid gap-1">
      <span><StatusBadge tone={HEALTH[t.health].tone}>{HEALTH[t.health].word}</StatusBadge></span>
      {t.health_reasons.slice(0, 2).map((r) => (
        <p key={r.code} className={r.tone === "info" ? s.boxMuted : s.boxText}>{reasonWords(r)}</p>
      ))}
      {more > 0 && <p className={s.boxMuted}>dan {more} hal lain</p>}
      {linked && t.health !== "ok" && (
        <Link prefetch={false} className={s.rowLink} href="/vendor/kesehatan">
          Buka Kesehatan Sistem
          <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
        </Link>
      )}
    </div>
  );
}

export function TenantList({ rows, status = null, search = "", healthLink = false, canAdd = false }: {
  rows: TenantRow[]; status?: StatusFilter | null; search?: string; healthLink?: boolean; canAdd?: boolean;
}) {
  const needle = search.toLocaleLowerCase("id");
  const found = needle ? rows.filter((r) => `${r.name ?? NO_NAME} ${r.branch_code ?? ""}`.toLocaleLowerCase("id").includes(needle)) : rows;
  const shown = status ? found.filter(STATUS_FILTER[status].of) : found;
  const money = rows.some((r) => r.fee !== null);
  // Two clinics may carry one name: then the code of the first branch and the day it was added tell them apart.
  const names = new Map<string, number>();
  for (const r of rows) names.set(r.name ?? "", (names.get(r.name ?? "") ?? 0) + 1);
  const twin = (t: TenantRow) => ((names.get(t.name ?? "") ?? 0) > 1 ? `Kode ${t.branch_code ?? "belum ada"}, ditambahkan ${wibDay(t.created_at)}` : null);
  const at = (f: StatusFilter | null, q = search) => {
    const p = new URLSearchParams();
    if (f) p.set("status", f);
    if (q) p.set("cari", q);
    return p.size ? `${HREF}?${p}` : HREF;
  };

  if (rows.length === 0) {
    return (
      <ListEmpty title="Belum ada klinik." action={canAdd && <Link prefetch={false} className={s.primary} href={`${HREF}/baru`}>Tambah Klinik</Link>}>
        Klinik tampil di sini setelah ditambahkan.
      </ListEmpty>
    );
  }
  const branches = shown.reduce((n, r) => n + r.branches, 0);
  return (
    <section className={s.section} aria-labelledby="daftar">
      <div className={s.header}>
        <div className={s.head}>
          <h2 id="daftar" className={s.sectionTitle}>Daftar klinik</h2>
          <p className={s.help}>
            {status || search ? `${count.format(shown.length)} dari ${count.format(rows.length)} klinik` : `${count.format(rows.length)} klinik, ${count.format(branches)} cabang`}
          </p>
        </div>
        <form method="get" action={HREF} role="search" className="flex min-w-0 flex-wrap items-center gap-2">
          {status && <input type="hidden" name="status" value={status} />}
          <input className={`${s.input} w-60! max-w-full`} type="search" name="cari" defaultValue={search} maxLength={80} placeholder="Cari nama atau kode" aria-label="Cari klinik" />
          <button type="submit" className={s.plain}><Search aria-hidden="true" className="size-4" />Cari</button>
        </form>
      </div>
      <div className={s.sectionHead}>
        <LinkTabs
          label="Saring status"
          ariaCurrent="true"
          items={[
            { label: "Semua", href: at(null), active: status === null, count: found.length },
            ...(Object.keys(STATUS_FILTER) as StatusFilter[]).map((f) => ({ label: STATUS_FILTER[f].label, href: at(f), active: status === f, count: found.filter(STATUS_FILTER[f].of).length })),
          ]}
        />
        {(status || search) && <Link prefetch={false} className={s.plain} href={HREF}>Hapus Filter</Link>}
      </div>
      {shown.length === 0 ? (
        <ListEmpty filtered title={search ? `Tidak ada klinik yang cocok dengan "${search}".` : "Tidak ada klinik untuk filter ini."} />
      ) : (
        <>
          <div className={s.tableWrap} role="region" aria-label="Daftar klinik" tabIndex={0}>
            <table className={s.table}>
              <caption className="sr-only">Daftar klinik</caption>
              <thead>
                <tr>
                  <th scope="col">Klinik</th>
                  <th scope="col">Status</th>
                  <th scope="col">Kondisi</th>
                  <th scope="col">Pemakaian</th>
                  {money && <th scope="col" className={s.num}>Biaya Bulanan</th>}
                  {money && <th scope="col">Status Bayar</th>}
                </tr>
              </thead>
              <tbody>
                {shown.map((t) => (
                  <tr key={t.id} className="align-top">
                    <th scope="row" className="min-w-48">
                      <Link prefetch={false} className={s.rowLink} href={`${HREF}/${t.id}`}>{t.name ?? NO_NAME}</Link>
                      <p className={s.help}>{lineOf(t)}</p>
                      {twin(t) && <p className={s.help}>{twin(t)}</p>}
                    </th>
                    <td><StatusBadge tone={STATE[t.state].badgeTone}>{STATE[t.state].label}</StatusBadge></td>
                    <td className="min-w-56"><Condition t={t} linked={healthLink} /></td>
                    <td>{t.go_live ? usedWords(t.used_days_7) : <span className={s.boxMuted}>Belum beroperasi</span>}</td>
                    {money && (
                      <td className={`${s.num} whitespace-nowrap`}>
                        {t.fee === null ? "" : rupiah(t.fee)}
                        {t.fee_source === "default" && <p className={s.help}>standar</p>}
                      </td>
                    )}
                    {money && <td>{t.payment && <StatusBadge tone={PAYMENT[t.payment].badgeTone}>{PAYMENT[t.payment].label}</StatusBadge>}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className={s.cards} aria-label="Daftar klinik">
            {shown.map((t) => (
              <li key={t.id} className={s.card}>
                <div className={`${s.rowHead} items-center!`}>
                  <Link prefetch={false} className={s.rowLink} href={`${HREF}/${t.id}`}>{t.name ?? NO_NAME}</Link>
                  <div className="shrink-0"><StatusBadge tone={STATE[t.state].badgeTone}>{STATE[t.state].label}</StatusBadge></div>
                </div>
                <p className={s.boxMuted}>{lineOf(t)}</p>
                {twin(t) && <p className={s.boxMuted}>{twin(t)}</p>}
                <Condition t={t} linked={healthLink} />
                <dl className={s.pairs}>
                  {t.go_live && <div><dt>Pemakaian</dt><dd>{usedWords(t.used_days_7)}</dd></div>}
                  {t.fee !== null && <div><dt>Biaya bulanan</dt><dd className={s.num}>{rupiah(t.fee)}{t.fee_source === "default" ? " (standar)" : ""}</dd></div>}
                  {t.payment && <div><dt>Status bayar</dt><dd><StatusBadge tone={PAYMENT[t.payment].badgeTone}>{PAYMENT[t.payment].label}</StatusBadge></dd></div>}
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
