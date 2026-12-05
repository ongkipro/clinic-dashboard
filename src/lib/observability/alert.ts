// Alert route (GAP-04, OBS-4): one notifier behind ALERT_* configuration — off when ALERT_WEBHOOK_URL is unset. It POSTs a short JSON
// text to a generic webhook (a Telegram bot sendMessage URL fits: set ALERT_WEBHOOK_CHAT_ID). Payload = probe name, status and reason
// codes only: never tenant, patient or request data. There is no mail transport in the codebase yet (the digest port has mocks only),
// so e-mail is not a channel here (W20 report, Needs owner). No SaaS telemetry SDK (AGENTS.md, OBS-6).
// Dedupe: the same probe+status+reasons is sent once per ALERT_DEDUPE_SECONDS; a recovery (degraded → ok) is sent once. Rate limit:
// at most ALERT_MAX_PER_HOUR sends per process.
// lazy: state is per process, so N app instances may each send once; upgrade = a dedupe row in the database if the app scales out.
import type { Check } from "./ops";

type Env = Partial<Record<string, string | undefined>>;
type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal; redirect: "error" }) => Promise<{ ok: boolean; status: number }>;
export type NotifyResult = "off" | "sent" | "deduped" | "rate_limited" | "quiet" | "failed";

const num = (raw: string | undefined, fallback: number) => {
  const n = Number(raw);
  return raw !== undefined && raw.trim() !== "" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
};

export function alertConfig(env: Env = process.env) {
  const raw = env.ALERT_WEBHOOK_URL?.trim() ?? "";
  let url: string | null = null;
  try {
    // https only, except a loopback stub for local tests
    const u = new URL(raw);
    if (u.protocol === "https:" || (u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname))) url = u.toString();
  } catch {
    url = null;
  }
  return {
    url,
    chatId: env.ALERT_WEBHOOK_CHAT_ID?.trim() || null,
    source: (env.ALERT_SOURCE ?? "").trim().slice(0, 40) || "klinikmu",
    dedupeMs: num(env.ALERT_DEDUPE_SECONDS, 1800) * 1000,
    maxPerHour: num(env.ALERT_MAX_PER_HOUR, 10),
  };
}

export function createNotifier(opts: { env?: Env; fetch?: Fetch; now?: () => number } = {}) {
  const cfg = alertConfig(opts.env);
  const send: Fetch = opts.fetch ?? ((url, init) => fetch(url, init));
  const now = opts.now ?? Date.now;
  const last = new Map<string, { sig: string; at: number; degraded: boolean }>();
  const sent: number[] = [];

  return async function notify(probe: string, check: Check): Promise<NotifyResult> {
    if (!cfg.url) return "off";
    if (check.status === "off") return "quiet";
    const t = now();
    const prev = last.get(probe);
    const degraded = check.status === "degraded";
    // ok with nothing to recover from is not news
    if (!degraded && !prev?.degraded) return "quiet";
    const sig = `${check.status}:${[...check.reasons].sort().join(",")}`;
    if (prev && prev.sig === sig && t - prev.at < cfg.dedupeMs) return "deduped";
    while (sent.length && t - sent[0] >= 3_600_000) sent.shift();
    if (sent.length >= cfg.maxPerHour) return "rate_limited";
    sent.push(t);
    last.set(probe, { sig, at: t, degraded });
    const text = degraded
      ? `[${cfg.source}] ${probe} DEGRADED: ${check.reasons.join(", ")}`
      : `[${cfg.source}] ${probe} pulih (ok)`;
    try {
      const res = await send(cfg.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...(cfg.chatId ? { chat_id: cfg.chatId } : {}), text, probe, status: check.status, reasons: check.reasons, at: new Date(t).toISOString() }),
        signal: AbortSignal.timeout(5000),
        redirect: "error", // the configured URL only, never where it points
      });
      if (res.ok) return "sent";
      console.error("alert: webhook refused", { probe, status: res.status });
    } catch (err) {
      console.error("alert: webhook failed", { probe, code: (err as { name?: string })?.name ?? "error" });
    }
    // a failed send does not count as delivered: the next probe retries (still inside the rate limit)
    if (prev) last.set(probe, prev);
    else last.delete(probe);
    return "failed";
  };
}

let shared: ReturnType<typeof createNotifier> | null = null;
export const notify = (probe: string, check: Check) => (shared ??= createNotifier())(probe, check);
