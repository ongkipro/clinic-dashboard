// Klinik, the list (UX-40): status, why a clinic needs a look (0402: the reason with its count and age, never only the word), how far its
// preparation is and whose turn it is, on how many days it was used, and the bill for the roles of Tagihan Server. Pure: rows in, markup
// out (tests render it with a hostile clinic name to prove names are escaped, SEC-21). Tabs and search live in the address.
import { ChevronRight, Search } from "lucide-react";
import Link from "next/link";
import { SectionCard } from "../../../components/dashboard/section-card";
import { type DataColumn, UntilTier } from "../../../components/templates/data-table";
import { ItemCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { buttonVariants } from "../../../components/ui/button";
import { FormInput } from "../../../components/ui/form-input";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { type ClinicStage, HEALTH, type HealthReason, reasonWords, stageView, STILL_DAYS } from "../../../modules/vendor/tenants/health";
import { rupiah } from "../tagihan/labels";
import { ListEmpty } from "../_lib/shell";
import { LINK, MUTED, TEXT } from "./parts";
import { NO_NAME } from "../../../modules/vendor/home/labels";

export { HEALTH };
export type Payment = "none" | "paid" | "closed" | "due" | "overdue" | "slip";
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

// The tab filters (?status=): one word per filter. "Perlu ditangani" goes across the states, so it counts more than the clinics that need a look on Beranda and Kesehatan Sistem: trouble, a step that waits for KlinikMu, or preparation without a change for days.
export const needsLook = (r: Pick<TenantRow, "state" | "health" | "stage">): boolean =>
  (r.state !== "closed" && r.health !== "ok") || (r.stage !== null && (stageView(r.stage).turn === "KlinikMu" || r.stage.still_days > STILL_DAYS));
// Trouble first, then what waits for KlinikMu, then the rest by name.
const rank = (r: TenantRow) => (r.state === "closed" ? 5 : r.health === "alert" ? 0 : r.health === "warning" ? 1 : r.stage && stageView(r.stage).turn === "KlinikMu" ? 2 : needsLook(r) ? 3 : 4);
export const STATUS_FILTER = {
  aktif: { label: "Aktif", of: (r) => r.state === "live" },
  "belum-aktif": { label: "Belum aktif", of: (r) => r.state === "provisioning" || r.state === "onboarding" },
  "perlu-dicek": { label: "Perlu ditangani", of: needsLook },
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
  slip: { label: "Menunggu bukti potong", badgeTone: "neutral" }, // 0427: only the PPh 23 part is open
  overdue: { label: "Lewat jatuh tempo", badgeTone: "danger" },
};

const count = new Intl.NumberFormat("id-ID");
const HREF = "/vendor/tenant";
const DAY = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" });
const WIB_DAY = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" });
/** A calendar date "YYYY-MM-DD" as "1 Des 2026". */
export const dayWords = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? DAY.format(new Date(`${d}T00:00:00Z`)) : d);
export const wibDay = (iso: string) => WIB_DAY.format(new Date(iso));
// A clinic that opened this week has no week behind it yet: it is counted from its opening and never called idle.
export const openedThisWeek = (goLive: string, now = Date.now()) => now - Date.parse(goLive) < 7 * 86_400_000;
export const usedWords = (n: number, goLive: string) =>
  openedThisWeek(goLive) ? (n === 0 ? "Baru dibuka, belum dipakai" : `Baru dibuka, dipakai ${n} hari`) : n === 0 ? "Tidak dipakai 7 hari ini" : `Dipakai ${n} dari 7 hari terakhir`;

const usage = (t: TenantRow) => (t.go_live ? usedWords(t.used_days_7, t.go_live) : "Belum beroperasi");

const lineOf = (t: TenantRow) =>
  [`${count.format(t.branches)} cabang`, t.go_live ? `beroperasi sejak ${dayWords(t.go_live)}` : null].filter(Boolean).join(" · ");

/** The state of things in words: the reasons of trouble, at most two, or the step of the preparation. */
function Condition({ t, linked }: { t: TenantRow; linked: boolean }) {
  if (t.stage) {
    const v = stageView(t.stage);
    return (
      <div className="grid gap-1">
        <span><StatusBadge tone={v.tone}>{v.word}</StatusBadge></span>
        <p className={MUTED}>
          {v.total !== null ? `${v.done} dari ${v.total} selesai. ` : ""}Menunggu {v.turn}: {v.next}
        </p>
        {t.stage.still_days > STILL_DAYS && <p className={TEXT}>Tidak ada perubahan {count.format(t.stage.still_days)} hari</p>}
        {t.health !== "ok" && t.health_reasons.filter((r) => r.tone !== "info").slice(0, 2).map((r) => <p key={r.code} className={TEXT}>{reasonWords(r)}</p>)}
      </div>
    );
  }
  if (t.state === "closed") return <span className={MUTED}>Akses sudah ditutup</span>;
  const more = t.health_reasons.length - 2;
  return (
    <div className="grid gap-1">
      <span><StatusBadge tone={HEALTH[t.health].tone}>{HEALTH[t.health].word}</StatusBadge></span>
      {t.health_reasons.slice(0, 2).map((r) => (
        <p key={r.code} className={r.tone === "info" ? MUTED : TEXT}>{reasonWords(r)}</p>
      ))}
      {more > 0 && <p className={MUTED}>dan {more} hal lain</p>}
      {linked && t.health !== "ok" && (
        <Link prefetch={false} className={LINK} href="/vendor/kesehatan">
          Buka Kesehatan Sistem
          <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
        </Link>
      )}
    </div>
  );
}

// Two clinics may carry one name: then the code of the first branch and the day it was added tell them apart.
type Named = { id: string; name: string | null; branch_code?: string | null };
const manyOf = (rows: readonly { name: string | null }[]) => {
  const n = new Map<string, number>();
  for (const r of rows) n.set(r.name ?? "", (n.get(r.name ?? "") ?? 0) + 1);
  return (r: { name: string | null }) => (n.get(r.name ?? "") ?? 0) > 1;
};
/** The name of each clinic, with its code when another clinic has the same name: for a choice, where there is no second line. */
export function clinicNames(rows: readonly Named[]): Map<string, string> {
  const many = manyOf(rows);
  return new Map(rows.map((r) => [r.id, `${r.name ?? NO_NAME}${many(r) ? ` (${r.branch_code ?? r.id.slice(0, 8)})` : ""}`]));
}
/** The clinics somebody can still do something for: a closed one is not offered. */
export const openClinics = (rows: readonly (Named & { state: string })[]) => {
  const names = clinicNames(rows);
  return rows.filter((r) => r.state !== "closed").map((r) => ({ id: r.id, name: names.get(r.id)! }));
};

export function TenantList({ rows, status = null, search = "", healthLink = false, canAdd = false }: {
  rows: TenantRow[]; status?: StatusFilter | null; search?: string; healthLink?: boolean; canAdd?: boolean;
}) {
  const needle = search.toLocaleLowerCase("id");
  const found = needle ? rows.filter((r) => `${r.name ?? NO_NAME} ${r.branch_code ?? ""}`.toLocaleLowerCase("id").includes(needle)) : rows;
  const shown = (status ? found.filter(STATUS_FILTER[status].of) : [...found]).sort((a, b) => rank(a) - rank(b)); // the database gives them by name
  const money = rows.some((r) => r.fee !== null);
  const many = manyOf(rows);
  const twin = (t: TenantRow) => (many(t) ? `Kode ${t.branch_code ?? "belum ada"}, ditambahkan ${wibDay(t.created_at)}` : null);
  const at = (f: StatusFilter | null, q = search) => {
    const p = new URLSearchParams();
    if (f) p.set("status", f);
    if (q) p.set("cari", q);
    return p.size ? `${HREF}?${p}` : HREF;
  };

  if (rows.length === 0) {
    return (
      <ListEmpty title="Belum ada klinik." action={canAdd && <Link prefetch={false} className={`${buttonVariants({ size: "sm" })} mt-1 no-underline`} href={`${HREF}/baru`}>Tambah Klinik</Link>}>
        Klinik tampil di sini setelah ditambahkan.
      </ListEmpty>
    );
  }
  const branches = shown.reduce((n, r) => n + r.branches, 0);
  const about = (t: TenantRow) => <><span className="block">{lineOf(t)}</span>{twin(t) && <span className="block">{twin(t)}</span>}</>;
  const columns: [DataColumn<TenantRow>, ...DataColumn<TenantRow>[]] = [
    { id: "klinik", label: "Klinik", cell: (t) => <ItemCell name={t.name ?? NO_NAME} href={`${HREF}/${t.id}`} code={<>{about(t)}<UntilTier at="t4">{usage(t)}</UntilTier></>} /> },
    { id: "status", label: "Status", cell: (t) => <StatusBadge tone={STATE[t.state].badgeTone}>{STATE[t.state].label}</StatusBadge> },
    { id: "kondisi", label: "Kondisi", fill: true, cell: (t) => <Condition t={t} linked={healthLink} /> },
    { id: "pemakaian", label: "Pemakaian", at: "t4", off: (t) => !t.go_live, cell: usage },
    ...(money ? [{
      id: "biaya", label: "Biaya Bulanan", numeric: true, cell: (t: TenantRow) => (
        <>
          {t.fee !== null && <span className="block whitespace-nowrap">{rupiah(t.fee)}</span>}
          {t.fee_source === "default" && <span className="block text-xs text-muted-foreground">standar</span>}
          {t.payment && <span className="mt-1 flex justify-end"><StatusBadge tone={PAYMENT[t.payment].badgeTone}>{PAYMENT[t.payment].label}</StatusBadge></span>}
        </>
      ),
    }] : []),
  ];
  return (
    <SectionCard id="daftar" title="Daftar klinik" description={status || search ? `${count.format(shown.length)} dari ${count.format(rows.length)} klinik` : `${count.format(rows.length)} klinik, ${count.format(branches)} cabang`}>
      <div data-slot="list-toolbar" className="flex min-w-0 flex-wrap items-center gap-2 print:hidden">
        {/* As the search of every list: Enter, or the search key of a phone, sends it. */}
        <form method="get" action={HREF} role="search" className="relative flex min-w-0 max-[699px]:w-full min-[700px]:max-w-80 min-[700px]:flex-[1_1_11rem]">
          {status && <input type="hidden" name="status" value={status} />}
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <FormInput type="search" name="cari" defaultValue={search} maxLength={80} placeholder="Nama atau kode" aria-label="Cari klinik" className="pl-9 text-ellipsis" />
        </form>
        <LinkTabs
          label="Saring status"
          variant="pills"
          ariaCurrent="true"
          items={[
            { label: "Semua", href: at(null), active: status === null, count: found.length },
            ...(Object.keys(STATUS_FILTER) as StatusFilter[]).map((f) => ({ label: STATUS_FILTER[f].label, href: at(f), active: status === f, count: found.filter(STATUS_FILTER[f].of).length })),
          ]}
        />
        {(status || search) && <Link prefetch={false} className={`${buttonVariants({ variant: "ghost", size: "sm" })} no-underline`} href={HREF}>Hapus Filter</Link>}
      </div>
      {shown.length === 0 ? (
        <ListEmpty filtered title={search ? `Tidak ada klinik yang cocok dengan "${search}".` : "Tidak ada klinik untuk filter ini."} />
      ) : (
        <TableOrRows label="Daftar klinik" columns={columns} rows={shown} rowKey={(t) => t.id} from="48em" row={(t) => (
          <WorkRow key={t.id} name={t.name ?? NO_NAME} href={`${HREF}/${t.id}`} badge={<StatusBadge tone={STATE[t.state].badgeTone}>{STATE[t.state].label}</StatusBadge>}
            detail={<>{about(t)}<span className="block">{usage(t)}</span></>}>
            <Condition t={t} linked={healthLink} />
            {(t.fee !== null || t.payment) && (
              <p className={`${MUTED} flex flex-wrap items-center gap-x-2 gap-y-1`}>
                {t.fee !== null && <span>{`Biaya bulanan ${rupiah(t.fee)}${t.fee_source === "default" ? " (standar)" : ""}`}</span>}
                {t.payment && <StatusBadge tone={PAYMENT[t.payment].badgeTone}>{PAYMENT[t.payment].label}</StatusBadge>}
              </p>
            )}
          </WorkRow>
        )} />
      )}
    </SectionCard>
  );
}
