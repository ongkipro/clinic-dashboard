// HYG-AUDIT-69: old path-form links (/undangan/<token>, /vendor/undangan/<token>, /masuk/pulihkan/<token>, handed out before the
// fragment form) keep working until they expire. Their route handler answers with this fixed page: no token in the body, a header
// or a log line (a page route would echo the request path in Next's RSC payload). Its one inline script, allowed by the proxy's
// per-request CSP nonce, moves the token from the path to the fragment in the browser and replaces the history entry. The request
// for the old link itself still carried the token in its path (documented residual, OBSERVABILITY.md).
const NONCE = /'nonce-([A-Za-z0-9+/=]+)'/;

export function legacyLinkPage(request: Request, base: string): Response {
  const nonce = NONCE.exec(request.headers.get("content-security-policy") ?? "")?.[1] ?? "";
  const script = `location.replace(${JSON.stringify(`${base}#`)}+location.pathname.slice(${base.length + 1}))`;
  const html =
    `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>Membuka tautan…</title></head>` +
    `<body><noscript>Aktifkan JavaScript untuk membuka tautan ini.</noscript><script nonce="${nonce}">${script}</script></body></html>`;
  return new Response(html, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" },
  });
}
