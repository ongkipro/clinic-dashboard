// Public pixel consent & withdrawal POST handler (PR-39, UX-51; T-127 r4).
// Extracted into a sibling module so Next.js App Router route.ts exports ONLY HTTP POST.
// On the clinic's own host only (DOM-1); verifies full Origin (scheme + host) & Fetch Metadata, resolves live published pixel config
// + persisted pixelConfigRevision strictly on the server, verifies banner presentation token without mutating
// newer choices on stale-tab submit, signs HMAC-SHA256 HttpOnly __Host- cookie of that host, and handles
// explicit withdrawal ("cabut") without ever mutating another tenant's consent cookie.
import type { Pool, PoolClient } from "pg";
import { NextResponse, type NextRequest } from "next/server";
import { resolvePublicSiteBySlug } from "../../../../../modules/public-site";
import { requestClinic } from "../../../../../modules/public-site/hosts";
import {
  buildClearConsentCookieHeader,
  buildSetConsentCookieHeader,
  hasActivePixel,
  normalizeActivePixelConfig,
  pixelConsentSecret,
  redactedPublicPath,
  signPixelConsentCookie,
  verifyBannerPresentationToken,
} from "../../../../(public)/_pixel-policy";
import { FORM_MAX, limitedBody } from "../../../../../lib/limited-body";

type Db = Pick<Pool, "query"> | Pick<PoolClient, "query">;

const SEC_HEADERS = {
  "cache-control": "private, no-store",
  "cdn-cache-control": "no-store",
  vary: "Cookie",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
} as const;

export async function handlePixelConsentPost(
  request: NextRequest,
  deps?: { db?: Db; env?: Partial<Record<string, string>> },
) {
  const env = deps?.env ?? process.env;
  const db = deps?.db ?? (await (await import("../../../../../modules/org/context/store")).appPool());
  const clinic = await requestClinic(request, db, { write: true, env });
  if (typeof clinic === "number") {
    return new NextResponse(null, { status: clinic, headers: SEC_HEADERS });
  }
  const slug = clinic.slug;

  const sent = await limitedBody(request, FORM_MAX);
  if (!sent) return new NextResponse(null, { status: 413, headers: SEC_HEADERS });
  const form = await sent.formData().catch(() => null);
  if (!form) {
    return new NextResponse(null, { status: 400, headers: SEC_HEADERS });
  }

  const rawReturn = String(form.get("kembali") ?? "/").trim();
  const safeReturn = redactedPublicPath(rawReturn, slug) ?? "/";
  const choice = String(form.get("pilihan") ?? "").trim().toLowerCase();
  // Relative, as the booking routes: the browser resolves it against the clinic's host.
  const back = () => new NextResponse(null, { status: 303, headers: { ...SEC_HEADERS, Location: safeReturn } });

  if (choice === "cabut") {
    const resp = back();
    resp.headers.append("set-cookie", buildClearConsentCookieHeader());
    return resp;
  }

  if (choice !== "terima" && choice !== "tolak") {
    return new NextResponse(null, { status: 400, headers: SEC_HEADERS });
  }

  const secret = pixelConsentSecret(env);
  if (!secret) {
    // Missing secret must neither sign nor clear a cookie (no stale/misconfig response may erase a choice).
    return back();
  }

  const resolved = await resolvePublicSiteBySlug(slug, db);
  if (resolved.state !== "published") {
    // Unpublished/unknown site must not emit a clearing Set-Cookie (prevents delayed stale response erasing a republished choice).
    return new NextResponse(null, { status: 404, headers: SEC_HEADERS });
  }

  const activeConfig = normalizeActivePixelConfig({
    metaPixelId: resolved.metaPixelId,
    gaMeasurementId: resolved.gaMeasurementId,
    revision: resolved.pixelConfigRevision,
  });
  if (!hasActivePixel(activeConfig)) {
    // Disabled pixels must not emit a clearing Set-Cookie (0139 revision invalidates old cookies; delayed response cannot erase a later re-enabled choice).
    return back();
  }

  // Finding #1 (T-127 r3) + Finding #2 (T-127 r4): verify server-signed banner presentation token against live config
  // so a stale banner opened before pixel ID rotation cannot authorize the replacement pixel — AND reject without
  // mutating the cookie so a stale tab never erases a newer valid choice made in another tab!
  const presentationToken = String(form.get("t") ?? "").trim();
  if (
    !verifyBannerPresentationToken(secret, presentationToken, {
      slug: resolved.slug,
      config: activeConfig,
    })
  ) {
    return back();
  }

  const signed = signPixelConsentCookie(secret, {
    slug: resolved.slug,
    config: activeConfig,
    choice,
  });

  const resp = back();
  resp.headers.append("set-cookie", buildSetConsentCookieHeader(signed));
  return resp;
}
