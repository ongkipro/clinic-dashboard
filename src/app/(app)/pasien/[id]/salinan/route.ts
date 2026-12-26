// Salinan Rekam Medis (PR-49 Must, UX-29 17:235; HYG-AUDIT-22): the patient's copy of signed record content as a PDF.
// POST only, same-origin, from the profile form with its rendered context, a reason and a per-intent idempotency key.
// The database decides (record_copy_request: doctor, records officer, facility head at the active branch, DEC-147; the
// patient must have a visit there; patient_copy capability), logs the request content-free and audits it (SEC-5,
// record_copy_produced). Nothing clinical is logged here: errors carry codes only. Never cached.
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { clinicClosed } from "../../../../../lib/refusal-text";
import { requestRecordCopy } from "../../../../../modules/clinical/records/records";
import { STALE_CONTEXT, staleContext } from "../../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { known } from "../../../kasir/retry";
import { GoLiveBlockedError } from "../../../../../modules/vendor/profile/profile";
import { logFailure } from "../../../../../lib/log";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
const COPY: Record<string, [number, string]> = {
  ERR_FORBIDDEN: [403, "Salinan belum bisa dibuat. Pilih cabang dulu, atau minta petugas yang memiliki akses salinan rekam medis."],
  ERR_NOT_FOUND: [404, "Pasien tidak ditemukan atau belum pernah berkunjung di cabang aktif."],
  ERR_TENANT_SUSPENDED: [409, clinicClosed("Salinan belum bisa dibuat")],
  ERR_IDEMPOTENCY_CONFLICT: [409, "Permintaan ini sudah dikirim dengan alasan lain. Muat ulang halaman."],
  ERR_INVALID_INPUT: [400, "Tulis alasan permintaan salinan (3 sampai 300 huruf)."],
  CONSENT_DATE: [400, "Isi tanggal pasien menyetujui: tidak lebih dari hari ini dan tidak sebelum kunjungan pertamanya."],
  ERR_VERSION_CONFLICT: [409, STALE_CONTEXT],
};
// `keep`: the form sends the same key again. True for a refusal before the database (the key may be the one of an unknown outcome, HYG-AUDIT-96);
// false for a malformed key and for a known answer of the database.
const refuse = (code: string, fallback?: [number, string], keep = true) => {
  const [status, message] = fallback ?? COPY[code] ?? COPY.ERR_FORBIDDEN; // the words of the place come first
  return Response.json({ error: code, message, keep }, { status, headers: NO_STORE });
};
function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

export async function GET(): Promise<Response> {
  return new Response("Method Not Allowed", { status: 405, headers: { ...NO_STORE, allow: "POST" } });
}

export async function POST(req: Request, ctx: RouteContext<"/pasien/[id]/salinan">): Promise<Response> {
  if (!sameOrigin(req)) return refuse("ERR_FORBIDDEN", [403, "Permintaan lintas asal ditolak."]);
  const { id } = await ctx.params;
  if (!UUID.test(id)) return refuse("ERR_NOT_FOUND");
  const rc = await requestContext();
  if (rc.kind === "redirect") return refuse("ERR_UNAUTHENTICATED", [401, "Sesi tidak aktif. Masuk kembali."]);
  if (rc.kind === "blocked") return refuse("ERR_FORBIDDEN");
  let fd: FormData;
  try {
    fd = await req.formData();
  } catch {
    return refuse("ERR_INVALID_INPUT");
  }
  if (staleContext(fd, rc.active.context)) return refuse("ERR_VERSION_CONFLICT");
  const key = typeof fd.get("key") === "string" ? (fd.get("key") as string) : "";
  const reason = typeof fd.get("reason") === "string" ? (fd.get("reason") as string).trim() : "";
  // ACCESS-02: records of the other branches only with the patient's consent and its date; the database checks the date again.
  const all = fd.get("all_branches") === "1";
  const consentedOn = all && typeof fd.get("consented_on") === "string" ? (fd.get("consented_on") as string).trim() : null;
  if (!UUID.test(key)) return refuse("ERR_VERSION_CONFLICT", undefined, false);
  if (reason.length < 3 || reason.length > 300) return refuse("ERR_INVALID_INPUT");
  // A real day: 2026-02-31 matches the pattern and would fail inside the database as an unknown error.
  const realDay = /^\d{4}-\d{2}-\d{2}$/.test(consentedOn ?? "") && new Date(`${consentedOn}T00:00:00Z`).toJSON()?.slice(0, 10) === consentedOn;
  if (all && !realDay) return refuse("CONSENT_DATE");
  try {
    const out = await withTenantContext(await appPool(), rc.active.context, (db) => requestRecordCopy(db, key, id, reason, consentedOn));
    return new Response(new Uint8Array(out.pdf), {
      headers: {
        ...NO_STORE,
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="salinan-rekam-medis-${out.requestId.slice(0, 8)}.pdf"`,
        "x-record-count": String(out.recordCount),
      },
    });
  } catch (e) {
    if (e instanceof GoLiveBlockedError) return refuse("ERR_FORBIDDEN", [403, "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu."], false);
    if (e instanceof CommandError) return refuse(all && e.code === "ERR_INVALID_INPUT" ? "CONSENT_DATE" : e.code, undefined, !known(e));
    logFailure("salinan-rekam-medis: failed", e);
    return Response.json({ error: "ERR_INTERNAL", message: "Salinan belum pasti dibuat. Kirim ulang untuk memastikan." }, { status: 500, headers: NO_STORE });
  }
}
