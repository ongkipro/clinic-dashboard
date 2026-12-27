// The Meta WhatsApp Cloud API adapter (HYG-AUDIT-31 preparation, wave 18; PR-6 OTP, PR-28/PR-31 sends). It implements the existing
// InboxPort (send a text or template, list templates, fetch a photo) over Graph with `fetch` (no SDK) and the public booking OTP port on top of it. It is
// reached only when WHATSAPP_* is fully set (config.ts); tests inject a recorded `fetch` (tests/messaging/cloud.test.ts), so no test or
// local run ever calls Meta. Message bodies are built here, at send time, from the params the definers return (ids-only outbox). Errors
// carry the operation and HTTP status only: never the token, the recipient or a provider body.
import type { PublicBookingOtpPort } from "../../public-site/booking/db";
import { type InboxPort, MediaFetchError, type RemoteTemplate, type SendFailure, type SendInput, type TemplateCategory } from "../inbox/port";
import { whatsappConfig, type WhatsappConfig } from "./config";

export const GRAPH_ORIGIN = "https://graph.facebook.com";
const TIMEOUT_MS = 15_000;
type Fetch = typeof fetch;

export class CloudApiError extends Error {
  override name = "CloudApiError";
  constructor(readonly op: string, readonly status: number | null, readonly outcome: SendFailure = "refused") {
    super(`whatsapp ${op} failed${status === null ? " (network or timeout)" : ` (HTTP ${status})`}`);
  }
}
// The connection was never made (no address, refused, no route in time), so nothing was sent. Any other network error may have come after Meta
// took the request: unknown.
const NEVER_CONNECTED = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"]);
// `syscall: "connect"` covers the unreachable networks; a host with several addresses fails with one error per address.
const neverConnected = (c: unknown): boolean => c instanceof AggregateError ? c.errors.length > 0 && c.errors.every(neverConnected)
  : NEVER_CONNECTED.has(String((c as { code?: unknown } | null | undefined)?.code)) || (c as { syscall?: unknown } | null | undefined)?.syscall === "connect";
const networkOutcome = (e: unknown): SendFailure => (neverConnected((e as { cause?: unknown } | null)?.cause) ? "not_sent" : "unknown");
const httpOutcome = (status: number): SendFailure => (status === 429 ? "not_sent" : status >= 500 || status === 408 ? "unknown" : "refused");

const ID = /^\d{5,32}$/;
const digits = (to: string) => {
  const d = to.replace(/\D/g, "");
  if (!/^[1-9]\d{7,14}$/.test(d)) throw new CloudApiError("recipient", null);
  return d;
};

// The exact Graph request for one send (exported for the recorded-fixture tests).
export function buildSendRequest(graphVersion: string, i: SendInput): { url: string; init: RequestInit } {
  if (!ID.test(i.phoneNumberId)) throw new CloudApiError("phone_number_id", null);
  const base = { messaging_product: "whatsapp", recipient_type: "individual", to: digits(i.to) };
  const body = i.kind === "text"
    ? { ...base, type: "text", text: { preview_url: false, body: i.body } }
    : {
        ...base,
        type: "template",
        template: {
          name: i.templateName,
          language: { code: i.language },
          components: [
            ...(i.params.length ? [{ type: "body", parameters: i.params.map((text) => ({ type: "text", text })) }] : []),
            // Authentication template, copy-code button: the code again as the button's parameter (Meta requires both, ≤ 15 chars).
            ...(i.otpButton ? [{ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: i.params[0] ?? "" }] }] : []),
          ],
        },
      };
  return {
    url: `${GRAPH_ORIGIN}/${graphVersion}/${i.phoneNumberId}/messages`,
    init: { method: "POST", headers: { authorization: `Bearer ${i.accessToken}`, "content-type": "application/json" }, body: JSON.stringify(body) },
  };
}

const CATEGORY: Record<string, TemplateCategory> = { UTILITY: "utility", MARKETING: "marketing", AUTHENTICATION: "authentication" };
// APPROVED sends; PENDING / IN_APPEAL wait; anything else (REJECTED, PAUSED, DISABLED, …) is not sendable.
const STATUS = (s: string): RemoteTemplate["status"] => (s === "APPROVED" ? "approved" : s === "PENDING" || s === "IN_APPEAL" ? "pending" : "rejected");

// Where Meta serves media from. The address comes out of an answer and the clinic's token goes with the request, so nothing else is asked.
const MEDIA_HOST = /^([a-z0-9-]+\.)*(fbsbx\.com|facebook\.com|fbcdn\.net|whatsapp\.net)$/;
export function mediaAddress(raw: unknown): URL | null {
  const u = typeof raw === "string" ? URL.parse(raw) : null;
  return u && u.protocol === "https:" && !u.port && !u.username && !u.password && MEDIA_HOST.test(u.hostname) ? u : null;
}
// The body up to `max` bytes; a longer one is cut off, whatever its header said.
async function bounded(res: Response, max: number): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of res.body ?? []) {
    size += part.length;
    if (size > max) throw new MediaFetchError("too_large"); // leaving the loop cancels the body
    parts.push(part);
  }
  return Buffer.concat(parts);
}

// Under vitest the adapters need an injected (recorded) fetch: a developer shell with WHATSAPP_* set can never make a test call Meta.
export function graphFetch(injected?: Fetch): Fetch {
  if (!injected && process.env.VITEST) throw new CloudApiError("live_fetch_in_test", null);
  return injected ?? fetch;
}
/** One request to Graph and its JSON answer; the error names the operation and the status only. */
export function graphCaller(f: Fetch) {
  return async function call(op: string, url: string, init: RequestInit): Promise<unknown> {
    let res: Response;
    try {
      res = await f(url, { ...init, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
      throw new CloudApiError(op, null, networkOutcome(e));
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined); // the status is the answer, whatever happens to the body
      throw new CloudApiError(op, res.status, httpOutcome(res.status));
    }
    try {
      return await res.json();
    } catch {
      throw new CloudApiError(op, res.status, "unknown");
    }
  };
}

export function createCloudInboxPort(cfg: Pick<WhatsappConfig, "graphVersion">, injected?: Fetch): InboxPort {
  const f = graphFetch(injected);
  const call = graphCaller(f);
  return {
    // No retry here: a send is not idempotent at Meta. The error's outcome tells runOutboundDispatch what the queue does with the message.
    async sendMessage(i) {
      const r = buildSendRequest(cfg.graphVersion, i);
      const out = (await call("send", r.url, r.init)) as { messages?: { id?: unknown }[] } | null;
      const id = out?.messages?.[0]?.id;
      if (typeof id !== "string" || !/^wamid\.[A-Za-z0-9_=+/-]{4,200}$/.test(id)) throw new CloudApiError("send_response", 200, "unknown");
      return { providerMessageId: id };
    },
    // Two requests (Meta's media reference, read on 25 December 2026): the id gives an address that works for five minutes, the address gives the bytes.
    async fetchMedia(i) {
      if (!/^[A-Za-z0-9_-]{1,200}$/.test(i.mediaId) || !ID.test(i.phoneNumberId)) throw new MediaFetchError("expired");
      const init = () => ({ method: "GET", headers: { authorization: `Bearer ${i.accessToken}` }, redirect: "error" as const, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const get = async (url: string) => {
        const res = await f(url, init());
        if (res.ok) return res;
        await res.body?.cancel().catch(() => undefined);
        // 400 and 404: Meta does not know this id (any more); everything else may pass
        throw new MediaFetchError(res.status === 400 || res.status === 404 || res.status === 410 ? "expired" : "unavailable");
      };
      try {
        const about = (await (await get(`${GRAPH_ORIGIN}/${cfg.graphVersion}/${i.mediaId}?phone_number_id=${i.phoneNumberId}`)).json()) as { url?: unknown; file_size?: unknown } | null;
        if (Number(about?.file_size) > i.maxBytes) throw new MediaFetchError("too_large");
        const address = mediaAddress(about?.url);
        if (!address) throw new MediaFetchError("unavailable");
        return await bounded(await get(address.href), i.maxBytes);
      } catch (e) {
        throw e instanceof MediaFetchError ? e : new MediaFetchError("unavailable");
      }
    },
    // lazy: the first 100 templates only (no paging); a clinic has a handful. Upgrade = follow paging.next.
    async fetchTemplates(i) {
      if (!ID.test(i.metaWabaId)) throw new CloudApiError("waba_id", null);
      const url = `${GRAPH_ORIGIN}/${cfg.graphVersion}/${i.metaWabaId}/message_templates?fields=name,language,category,status,components&limit=100`;
      const out = (await call("templates", url, { method: "GET", headers: { authorization: `Bearer ${i.accessToken}` } })) as {
        data?: { name?: string; language?: string; category?: string; status?: string; components?: { type?: string; text?: string }[] }[];
      };
      return (out.data ?? []).flatMap((t) => {
        const body = t.components?.find((c) => c.type === "BODY")?.text ?? "";
        const category = CATEGORY[t.category ?? ""];
        if (!t.name || !t.language || !category) return [];
        return [{ name: t.name, language: t.language, category, status: STATUS(t.status ?? ""), body, paramCount: new Set(body.match(/\{\{\d+\}\}/g) ?? []).size }];
      });
    },
  };
}

// The port of a clinic's own sends (queue, Pesan): the Cloud adapter once WHATSAPP_* is complete, else undefined. The callers decide what undefined
// means: the worker does not dispatch at all, Pesan keeps the mock outside production and refuses in production.
export function configuredInboxPort(): InboxPort | undefined {
  const cfg = whatsappConfig();
  return cfg ? createCloudInboxPort(cfg) : undefined;
}

// The public booking OTP sender (PR-6, OD-1): the platform number's approved authentication template `kode_otp` (copy-code button),
// language id. The code is built by the caller at send time and never stored or logged here.
export function createCloudOtpPort(cfg: WhatsappConfig, f?: Fetch): PublicBookingOtpPort {
  return {
    isAvailable: () => true,
    async sendOtp({ phoneE164, otpCode, templateName }) {
      await createCloudInboxPort(cfg, f).sendMessage({ kind: "template", metaWabaId: "", phoneNumberId: cfg.otpPhoneNumberId, to: phoneE164, templateName, language: "id",
        params: [otpCode], otpButton: true, accessToken: cfg.otpAccessToken });
    },
  };
}
