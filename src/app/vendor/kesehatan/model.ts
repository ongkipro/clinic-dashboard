// Konsol Vendor › Kesehatan Platform, pure (UX-45, PR-62, OBS-2–OBS-4; T-118, Panel 2 D1 = Option A). The reader vendor_console_health
// (SQL-DRAFT.sql) returns aggregates only; projectHealth keeps an explicit allowlist of keys so a reader that returned more (patient ids,
// contacts, payloads, provider bodies, amounts, order refs) renders none of it (PR-60, PR-62 "error codes and counts only"). Error codes
// pass a strict pattern or become "lainnya". Uptime and the app error rate have no source yet: they are "not_measured" and render
// "Belum terpantau" — never a fake 0 or 100 %. GAP-04: worker heartbeat and backup age come from ops_health_snapshot (drizzle/0180, the guarded
// reader's `ops` key, data.ts opsView); a missing snapshot, a worker never seen or no backup record is red, not "Belum terpantau" (console-17).
// 0606: what needs a look is decided by the database alone (vendor_tenant_health_reasons), so this page, Beranda and Klinik count the same clinics. The
// worker/backup checks use src/lib/observability/ops.ts thresholdsFrom.
// No database, no Next.js: tests/vendor/health.test.ts runs this module.
import type { Check, OpsSnapshot } from "../../../lib/observability/ops";
import { type HealthReason, reasonWords } from "../../../modules/vendor/tenants/health";

export const HEALTH_ROLES = ["platform_owner", "support"] as const;
export const ROUTE = "/vendor/kesehatan";

export const PROVIDERS = ["outbox", "whatsapp", "satusehat", "payment_webhook", "meta_webhook"] as const;
export type Provider = (typeof PROVIDERS)[number];
export const PROVIDER_LABEL: Record<Provider, string> = {
  outbox: "Pekerjaan latar", whatsapp: "WhatsApp keluar", satusehat: "SATUSEHAT", payment_webhook: "Kabar pembayaran", meta_webhook: "WhatsApp masuk",
};

// The matters of a clinic that belong to no service: its audit log and its data export.
export const CLINIC_LABEL = "Data klinik";
export const labelOf = (p: Provider | "clinic") => (p === "clinic" ? CLINIC_LABEL : PROVIDER_LABEL[p]);
const OWNER_OF: readonly [string, Provider][] = [["events_", "outbox"], ["whatsapp_", "whatsapp"], ["satusehat_", "satusehat"], ["payment_", "payment_webhook"], ["meta_", "meta_webhook"]];
const serviceOf = (code: string): Provider | "clinic" => OWNER_OF.find(([start]) => code.startsWith(start))?.[1] ?? "clinic";

export const NOT_MEASURED = ["uptime", "error_rate"] as const;
export type NotMeasuredKey = (typeof NOT_MEASURED)[number];
export const NOT_MEASURED_COPY: Record<NotMeasuredKey, { label: string; why: string }> = {
  uptime: { label: "Ketersediaan aplikasi", why: "Pemeriksaan otomatis belum dipasang" },
  error_rate: { label: "Kesalahan aplikasi", why: "Penghitung kesalahan belum dipasang" },
};

const CODE = /^[A-Za-z][A-Za-z0-9_.]{1,48}$/;
export const OTHER = "lainnya";
export const safeCode = (v: unknown): string => (typeof v === "string" && CODE.test(v) ? v : OTHER);

// Metric values: a count, a duration in seconds, an instant, or not measured. An unknown or malformed value is "invalid", never 0.
export type Count = { kind: "count"; value: number } | { kind: "none" };
const int = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);
const cnt = (v: unknown): Count => (int(v) === null ? { kind: "none" } : { kind: "count", value: int(v)! });
const iso = (v: unknown): string | null => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

export type ProviderRow = {
  provider: Provider | "clinic";
  reasons: HealthReason[]; // why it needs a look, as the database says
  open: Count; // queued / received-unprocessed
  oldestSeconds: number | null; // age of the oldest open item
  failed1h: Count;
  failed24h: Count;
  attempts1h: Count; // denominator of the SATUSEHAT failure rate
  deadLetter: Count; // outbox only (r2): exhausted receipts NOW — a stock, not a 24-hour flow; "none" for the other providers
  codes: { code: string; count: number }[]; // top error / hold / deferral codes
  lastActivity: string | null; // ISO; the worker-activity proxy
};
export type TenantHealth = { id: string; name: string | null; state: string; providers: ProviderRow[] };
export type Health = {
  at: string;
  tenants: TenantHealth[];
  platform: { unrouted: Count; walArchivedAt: string | null; walFailedAt: string | null; walReadable: boolean };
  notMeasured: NotMeasuredKey[];
  // GAP-04: null when the snapshot could not be read; the page then says that worker and backup are not seen.
  ops: { worker: { snap: OpsSnapshot["worker"]; outbox: OpsSnapshot["outbox"]; check: Check }; backup: { snap: OpsSnapshot["backup"]; check: Check }; audit: { snap: OpsSnapshot["audit"]; check: Check } | null } | null;
};
export type OpsInput = { snapshot: OpsSnapshot; worker: Check; backup: Check; audit?: Check } | null;
export type Projection = { kind: "ok"; health: Health } | { kind: "invalid" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATES = new Set(["provisioning", "onboarding", "live", "suspended", "exit", "closed"]);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function codes(v: unknown): { code: string; count: number }[] {
  if (!Array.isArray(v)) return [];
  const merged = new Map<string, number>();
  for (const x of v) {
    const o = obj(x);
    const n = int(o.count);
    if (n === null || n === 0) continue;
    const c = safeCode(o.code);
    merged.set(c, (merged.get(c) ?? 0) + n);
  }
  return [...merged.entries()].map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count || a.code.localeCompare(b.code)).slice(0, 5);
}

const TONES = new Set(["alert", "warning", "info"]);
function reasons(v: unknown): HealthReason[] {
  return (Array.isArray(v) ? v : []).map(obj).filter((r) => typeof r.tone === "string" && TONES.has(r.tone) && safeCode(r.code) !== OTHER)
    .map((r) => ({ code: r.code as string, tone: r.tone as HealthReason["tone"], count: int(r.count) ?? 0, oldest_seconds: int(r.oldest_seconds) }));
}

function provider(p: Provider | "clinic", v: unknown, why: HealthReason[]): ProviderRow {
  const o = obj(v);
  const oldest = int(o.oldest_seconds);
  return { provider: p, reasons: why.filter((r) => serviceOf(r.code) === p), open: cnt(o.open), oldestSeconds: oldest, failed1h: cnt(o.failed_1h), failed24h: cnt(o.failed_24h), attempts1h: cnt(o.attempts_1h),
    deadLetter: cnt(o.dead_letter), codes: codes(o.codes), lastActivity: iso(o.last_activity) };
}

// Allowlist projection. Reads exactly: at; tenants[].{id, name, state, reasons[].{code, tone, count, oldest_seconds}, providers.<PROVIDERS>.{open, oldest_seconds, failed_1h, failed_24h,
// attempts_1h, dead_letter, codes[].{code, count}, last_activity}}; platform.{unrouted, wal_archived_at, wal_failed_at, wal_readable}; not_measured.
export function projectHealth(raw: unknown, opsIn: OpsInput = null): Projection {
  const r = obj(raw);
  const at = iso(r.at);
  if (!at || !Array.isArray(r.tenants)) return { kind: "invalid" };
  const tenants: TenantHealth[] = [];
  for (const t of r.tenants) {
    const o = obj(t);
    if (typeof o.id !== "string" || !UUID.test(o.id) || typeof o.state !== "string" || !STATES.has(o.state)) return { kind: "invalid" };
    const name = typeof o.name === "string" && o.name.trim() !== "" ? o.name.slice(0, 120) : null;
    const ps = obj(o.providers);
    const why = reasons(o.reasons);
    const own = provider("clinic", null, why);
    tenants.push({ id: o.id, name, state: o.state, providers: [...PROVIDERS.map((p) => provider(p, ps[p], why)), ...(own.reasons.length > 0 ? [own] : [])] });
  }
  const pl = obj(r.platform);
  const nm = Array.isArray(r.not_measured) ? r.not_measured.filter((x): x is NotMeasuredKey => (NOT_MEASURED as readonly unknown[]).includes(x)) : [];
  const ops: Health["ops"] = opsIn && {
    worker: { snap: opsIn.snapshot.worker, outbox: opsIn.snapshot.outbox, check: opsIn.worker },
    backup: { snap: opsIn.snapshot.backup, check: opsIn.backup },
    audit: opsIn.audit && opsIn.snapshot.audit.checkedAt ? { snap: opsIn.snapshot.audit, check: opsIn.audit } : null,
  };
  return {
    kind: "ok",
    health: {
      at, tenants: tenants.sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "", "id") || a.id.localeCompare(b.id)),
      platform: { unrouted: cnt(pl.unrouted), walArchivedAt: iso(pl.wal_archived_at), walFailedAt: iso(pl.wal_failed_at), walReadable: pl.wal_readable === true },
      // Option A: a source without data is always reported as not measured, whatever the reader says.
      notMeasured: [...new Set<NotMeasuredKey>([...NOT_MEASURED, ...nm])],
      ops,
    },
  };
}

// ── status per provider row ───────────────────────────────────────────────────────────────────────────────────────────────────
export type Tone = "ok" | "warning" | "alert" | "off" | "idle" | "none";
export type Status = { tone: Tone; reasons: { code: string; text: string }[] };
// Nothing ran, nothing waits, nothing failed: no evidence that the service works, so never a green "Normal". The outbox reader has no
// last activity; there the worker's heartbeat (`workerSeen`) is the evidence.
const nil = (c: Count) => c.kind === "none" || c.value === 0;
const idle = (row: ProviderRow, workerSeen: boolean) =>
  (row.provider === "outbox" ? !workerSeen : row.lastActivity === null) && row.oldestSeconds === null
  && [row.open, row.failed1h, row.failed24h, row.attempts1h, row.deadLetter].every(nil);
// `off`: the clinic has not connected the service, so what waits there is no fault and is not counted.
export function statusOf(row: ProviderRow, workerSeen = true): Status {
  const why = row.reasons.map((r) => ({ code: r.code, text: reasonWords(r) }));
  const has = (tone: HealthReason["tone"]) => row.reasons.some((r) => r.tone === tone);
  if (has("alert")) return { tone: "alert", reasons: why };
  if (has("warning")) return { tone: "warning", reasons: why };
  if (has("info")) return { tone: "off", reasons: why };
  if (row.open.kind === "none" && row.failed24h.kind === "none" && row.deadLetter.kind === "none") return { tone: "none", reasons: [] };
  return { tone: idle(row, workerSeen) ? "idle" : "ok", reasons: [] };
}
const rowNeedsAttention = (p: ProviderRow) => p.reasons.some((r) => r.tone !== "info");
export const needsAttention = (t: TenantHealth) => t.providers.some(rowNeedsAttention);

// GAP-04 reason codes (src/lib/observability/ops.ts) in the console's words.
export const OPS_REASON: Record<string, string> = {
  worker_never_seen: "Belum ada tanda proses berjalan", worker_stale: "Tanda terakhir lewat batas", worker_job_errors: "Ada pekerjaan yang gagal",
  outbox_backlog: "Pekerjaan tertua menunggu lewat batas", outbox_dead_letter: "Ada pekerjaan yang gagal, percobaan habis",
  backup_missing: "Belum ada catatan cadangan", backup_stale: "Cadangan terakhir lewat batas", wal_archive_failing: "Arsip database sedang gagal",
  audit_chain_broken: "Ada catatan yang diubah atau hilang", audit_check_stale: "Pemeriksaan harian terlambat", audit_copy_stale: "Salinan harian terlambat",
  wal_gap_possible: "Arsip database mungkin tidak lengkap, perlu cadangan baru",
};
export const opsReasons = (c: Check) => c.reasons.map((r) => OPS_REASON[r] ?? OTHER);

// ── formatting ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
const nf = new Intl.NumberFormat("id-ID");
// A count without a source is said, never 0 (the outbox records no failure time, the payment webhook has no queue).
export const showCount = (c: Count) => (c.kind === "count" ? nf.format(c.value) : "Tidak diukur");
export function duration(s: number): string {
  if (s < 60) return `${s} detik`;
  if (s < 3600) return `${Math.floor(s / 60)} menit`;
  if (s < 86_400) return `${Math.floor(s / 3600)} jam ${Math.floor((s % 3600) / 60)} menit`;
  return `${Math.floor(s / 86_400)} hari`;
}
const at = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
export const when = (iso: string | null) => (iso ? `${at.format(new Date(iso))} WIB` : "Belum ada");

// ── filters and page state ──────────────────────────────────────────────────────────────────────────────────────────────────
export type Filter = { provider: Provider | null; attention: boolean };
export function parseFilter(q: { penyedia?: unknown; perlu?: unknown }): Filter {
  const p = typeof q.penyedia === "string" && (PROVIDERS as readonly string[]).includes(q.penyedia) ? (q.penyedia as Provider) : null;
  return { provider: p, attention: q.perlu === "1" };
}
export function filterHref(f: Filter): string {
  const qs = new URLSearchParams({ ...(f.provider ? { penyedia: f.provider } : {}), ...(f.attention ? { perlu: "1" } : {}) }).toString();
  return qs ? `${ROUTE}?${qs}` : ROUTE;
}
// "Hanya yang perlu dicek" keeps only the rows that need it, not every row of a clinic that has one.
export function visible(h: Health, f: Filter): TenantHealth[] {
  return h.tenants
    .map((t) => ({ ...t, providers: t.providers.filter((p) => (!f.provider || p.provider === f.provider) && (!f.attention || rowNeedsAttention(p))) }))
    .filter((t) => t.providers.length > 0);
}
export type ViewState =
  | { kind: "permission" } | { kind: "error" } | { kind: "empty"; health: Health }
  | { kind: "filtered-empty"; health: Health; filter: Filter } | { kind: "ok"; health: Health; filter: Filter; rows: TenantHealth[] };
export function resolveView(i: { allowed: boolean; read: { ok: true; raw: unknown } | { ok: false } ; filter: Filter; ops?: OpsInput }): ViewState {
  if (!i.allowed) return { kind: "permission" };
  if (!i.read.ok) return { kind: "error" };
  const p = projectHealth(i.read.raw, i.ops ?? null);
  if (p.kind === "invalid") return { kind: "error" };
  if (p.health.tenants.length === 0) return { kind: "empty", health: p.health };
  const rows = visible(p.health, i.filter);
  if (rows.length === 0) return { kind: "filtered-empty", health: p.health, filter: i.filter };
  return { kind: "ok", health: p.health, filter: i.filter, rows };
}
