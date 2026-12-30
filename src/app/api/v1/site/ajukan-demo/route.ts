// POST /api/v1/site/ajukan-demo (HYG-AUDIT-94, RES2-20, §3.3.4; DEC-219): the Ajukan Demo form on SITE_HOST only (src/lib/hosts.ts
// SITE_API; src/proxy.ts lets POST alone through and refuses it on every other host). In order: same origin (the site host; in
// production https and SITE_HOST itself), an urlencoded body (no multipart, so no file can be sent) of at most 16 KiB, the client
// address (TRUSTED_IP_HEADER in production, src/lib/turnstile.ts), the privacy policy version the page showed (`versi`; a missing or
// other version answers `galat=versi`, so the version stored with the consent is the one the applicant read), the WhatsApp number in
// its +62 form, Turnstile (src/lib/turnstile.ts: fail-closed when configured or in production), then site_demo_application_submit,
// which checks every field again, enforces the quota on the keyed hash of the address's quota key and stores the consent time and
// that version (drizzle/0185).
// The enhanced form asks for JSON ({ ok } or { ok: false, galat, kolom }) and shows SentCard in place without storing field values in
// the URL, cookies or storage; a plain form post gets a 303 back to the form page with `terkirim=1` or `galat=` (and `kolom=`), never
// a field value. When an applicant corrects their number, the form sends `nomor_lama`: a valid previous number that differs from
// `whatsapp` prepends one line with its last four digits to `notes` (read as "Catatan pemohon" in Konsol Vendor, and removed when
// cleared), unless the combined text would exceed 1,000 characters; any other `nomor_lama` is ignored. Nothing personal is logged: a
// failure logs its error code only.
import { NextResponse, type NextRequest } from "next/server";
import { logFailure } from "../../../../../lib/log";
import { isSameBookingOrigin } from "../../../../../lib/public-origin";
import { publicClientIp, verifyTurnstile } from "../../../../../lib/turnstile";
import { appPool } from "../../../../../modules/org/context/store";
import { submitDemoApplication } from "../../../../../modules/vendor/demo/demo";
import { waNumber } from "../../../../../modules/public-site/booking/model";
import { SITE_PRIVACY_VERSION } from "../../../../klinikmu/_site";

const MAX_BODY = 16 * 1024;
const HEADERS = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
  "x-content-type-options": "nosniff",
} as const;

// The database names a field by its column; the form by its input name.
const FIELD: Record<string, string> = {
  name: "nama", role: "peran", clinic: "klinik", city: "kota", branches: "cabang", whatsapp: "whatsapp", email: "email", system: "sistem",
  notes: "catatan", consent: "setuju",
};

type Galat = "verifikasi" | "versi" | "data" | "batas" | "gagal";
const STATUS: Record<Galat, number> = { verifikasi: 403, versi: 409, data: 400, batas: 429, gagal: 503 };

const bare = (status: number) => new NextResponse(null, { status, headers: HEADERS });

export async function POST(request: NextRequest) {
  const json = (request.headers.get("accept") ?? "").includes("application/json");
  const answer = (galat?: Galat, kolom?: string) => {
    if (json) {
      const body = galat ? { ok: false, galat, ...(kolom ? { kolom } : {}) } : { ok: true };
      return NextResponse.json(body, { status: galat ? STATUS[galat] : 200, headers: HEADERS });
    }
    // Relative Location (RFC 9110 §10.2.2): the browser resolves it against the site host it posted to (form-action 'self').
    const qs = galat ? `galat=${galat}${kolom ? `&kolom=${kolom}` : ""}` : "terkirim=1";
    return new NextResponse(null, { status: 303, headers: { ...HEADERS, location: `/ajukan-demo?${qs}` } });
  };

  if (!isSameBookingOrigin(request, { DEPLOY_ENV: process.env.DEPLOY_ENV, BOOKING_HOST: process.env.SITE_HOST })) return bare(403);
  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/x-www-form-urlencoded") return bare(415);
  const length = request.headers.get("content-length");
  if (length === null) return bare(411);
  if (!/^\d+$/.test(length) || Number(length) > MAX_BODY) return bare(413);
  const ip = publicClientIp(request.headers);
  if (!ip) return bare(403);

  const form = new URLSearchParams(await request.text());
  const field = (k: string) => form.get(k) ?? "";
  if (field("versi") !== SITE_PRIVACY_VERSION) return answer("versi");
  const whatsapp = waNumber(field("whatsapp"));
  if (!whatsapp) return answer("data", "whatsapp");
  const old = waNumber(field("nomor_lama"));
  const typed = field("catatan");
  let notes = typed;
  if (old && old !== whatsapp) {
    const line = `Perbaikan nomor: pengajuan sebelumnya memakai nomor berakhiran ${old.slice(-4)}. Pakai nomor di pengajuan ini.`;
    const trimmed = typed.trim();
    const combined = trimmed ? `${line}\n${trimmed}` : line;
    if (combined.length <= 1000) notes = combined;
  }
  if (!(await verifyTurnstile(field("cf-turnstile-response").trim(), ip, request.headers.get("host")))) return answer("verifikasi");

  try {
    const r = await submitDemoApplication(
      await appPool(),
      {
        name: field("nama"), role: field("peran"), clinic: field("klinik"), city: field("kota"), branches: field("cabang"),
        whatsapp: `+${whatsapp}`, email: field("email"), system: field("sistem"), notes, consent: field("setuju") === "ya",
      },
      ip,
      SITE_PRIVACY_VERSION,
    );
    if (r.ok) return answer();
    if (r.reason === "rate_limited") return answer("batas");
    const kolom = FIELD[r.field];
    if (kolom) return answer("data", kolom);
    console.error("site: demo application refused on a server field", r.field);
    return answer("gagal");
  } catch (e) {
    logFailure("site: demo application not stored", e);
    return answer("gagal");
  }
}
