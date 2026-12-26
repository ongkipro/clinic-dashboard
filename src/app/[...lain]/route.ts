// An address of two or more words that no page answers to: the proxy's own "Halaman tidak ditemukan", the same bytes (src/lib/not-found-page.ts).
// Without this route Next sends its prerendered not-found page, whose scripts carry no nonce, so the CSP refuses each of them. This document has none.
import type { NextRequest } from "next/server";
import { type HostKind, hostConfigFromEnv, hostKind } from "../../lib/hosts";
import { notFoundDocument } from "../../lib/not-found-page";

function answer(request: NextRequest): Response {
  const headers = new Headers({ "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow" });
  const opened = (request.method === "GET" || request.method === "HEAD") && (request.headers.get("accept") ?? "").includes("text/html");
  if (!opened) return new Response(null, { status: 404, headers });
  // The proxy put this response's CSP on the request too: the document's one style takes the nonce from there (style-src asks for it on the console).
  const nonce = /'nonce-([A-Za-z0-9+/=]+)'/.exec(request.headers.get("content-security-policy") ?? "")?.[1] ?? "";
  const host: HostKind = hostKind(hostConfigFromEnv(process.env), request.headers.get("host")) ?? "booking";
  headers.set("content-type", "text/html; charset=utf-8");
  return new Response(notFoundDocument(host, nonce), { status: 404, headers });
}

export { answer as DELETE, answer as GET, answer as PATCH, answer as POST, answer as PUT };
