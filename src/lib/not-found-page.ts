// The page of an address nobody answers to, one per host. src/proxy.ts sends it for every refused address a browser opens, so it is one fixed
// string: no React, no script, no asset, no database, and the same bytes for every reason. It never repeats the address and never says that it
// belongs to another host. src/app/not-found.tsx and the public site's not-found show the same markup, so nobody can tell the two apart.
// Its look is the entry pages' (tinted frame, white panel); the colours are written out because no stylesheet of the app is loaded here.
import type { HostKind } from "./hosts";
import { PRODUCT } from "./product";

type Copy = { brand?: string; title: string; text: string; link?: { href: string; label: string }; console?: true };

const ADDRESS = "Periksa lagi alamatnya, atau mulai dari halaman utama.";
// "busy": the clinic's address is right but the database did not answer (503 of src/proxy.ts); the same for every address too.
// "clinic": a wrong path on the site of a clinic that is published; it says no more than its home page does.
export type Page = HostKind | "busy" | "clinic";
const COPY: Record<Page, Copy> = {
  app: { brand: PRODUCT, title: "Halaman tidak ditemukan", text: ADDRESS, link: { href: "/", label: "Ke Halaman Utama" } },
  vendor: { brand: `${PRODUCT} · Konsol Pengelola`, title: "Halaman tidak ditemukan", text: ADDRESS, link: { href: "/vendor", label: "Ke Beranda Konsol" }, console: true },
  site: { brand: PRODUCT, title: "Halaman tidak ditemukan", text: ADDRESS, link: { href: "/", label: "Ke Halaman Utama" } },
  // Patients see their clinic here, never our name; this page cannot know which clinic it was.
  booking: { title: "Halaman tidak ditemukan", text: "Halaman ini tidak ada atau sedang tidak dibuka. Periksa lagi tautannya, atau hubungi klinik Anda langsung." },
  clinic: { title: "Halaman tidak ditemukan", text: "Halaman ini tidak ada atau sudah dipindah. Mulai lagi dari beranda klinik.", link: { href: "/", label: "Ke Beranda" } },
  busy: { title: "Halaman belum bisa dibuka", text: "Ada gangguan sebentar. Tunggu satu menit, lalu buka lagi alamat ini." },
};

// An open door, a plant and a folded map: the scene "Tersesat" of components/art, in classes instead of style attributes (vendor CSP).
export const NOT_FOUND_SCENE = `<svg class="nf-art" viewBox="0 0 320 220" fill="none" aria-hidden="true" focusable="false"><ellipse cx="160" cy="203" rx="140" ry="9" class="nf-soft"/><path d="M70 34a10 10 0 0 1 10-10h84a10 10 0 0 1 10 10v168H70Z" class="nf-mid"/><path d="M82 36h80v166H82Z" class="nf-light"/><path d="M82 36l56 10v142l-56 14Z" class="nf-paper"/><path d="M92 54l36 6v44l-36 2Z" class="nf-soft"/><path d="M92 124l36-1v42l-36 7Z" class="nf-soft"/><circle cx="130" cy="114" r="4" class="nf-main"/><path d="M212 112l24-9 22 9 24-9v58l-24 9-22-9-24 9Z" class="nf-main"/><path d="M216 115.5l20-7.5v50l-20 7.5Z" class="nf-paper"/><path d="M236 108l22 9v50l-22-9Z" class="nf-soft"/><path d="M258 117l20-7.5v50l-20 7.5Z" class="nf-paper"/><path d="M222 146c8-14 16 6 26-6s14-10 22-10" class="nf-way"/><circle cx="270" cy="130" r="4" class="nf-main"/><path d="M200 184h92v7a4 4 0 0 1-4 4h-84a4 4 0 0 1-4-4Z" class="nf-mid"/><path d="M212 195h8v8h-8zM272 195h8v8h-8z" class="nf-mid"/><path d="M36 172h28l-4 30H40Z" class="nf-mid"/><path d="M50 172c-2-22-14-30-24-32 0 18 8 30 24 32Zm0 0c0-28 8-42 20-48 4 22-4 40-20 48Z" class="nf-main"/></svg>`;
// The KlinikMu mark (app.svg as a fixed string, no asset); the shield of the console.
const MARK = `<svg class="nf-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">`;
const FLOWER = `<svg class="nf-logo" viewBox="0 0 64 64" aria-hidden="true" focusable="false"><rect width="64" height="64" rx="14" fill="#0A6E86"/><g transform="translate(-2.5600000000000023 -2.5600000000000023) scale(1.08)"><g fill="#fff"><ellipse cx="32" cy="15.5" rx="5.6" ry="7.6" transform="rotate(0 32 25)"/><ellipse cx="32" cy="15.5" rx="5.6" ry="7.6" transform="rotate(72 32 25)"/><ellipse cx="32" cy="15.5" rx="5.6" ry="7.6" transform="rotate(144 32 25)"/><ellipse cx="32" cy="15.5" rx="5.6" ry="7.6" transform="rotate(216 32 25)"/><ellipse cx="32" cy="15.5" rx="5.6" ry="7.6" transform="rotate(288 32 25)"/></g><circle cx="32" cy="25" r="4.4" fill="#0A6E86"/><path d="M32 40v13" stroke="#fff" stroke-width="3.4" stroke-linecap="round"/><path d="M32 53c-9 0-14-4-14-10 8 0 14 3 14 10Zm0 0c9 0 14-4 14-10-8 0-14 3-14 10Z" fill="#fff"/></g></svg>`;
const SHIELD = `${MARK}<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/></svg>`;

export const NOT_FOUND_CSS = `.nf{--m:#0A6E86;--a:#07505F;--g:#F0FAFE;--g2:#F3F7FF;--s:#D4F3FE;--d:#86BFCD;box-sizing:border-box;display:grid;grid-template-rows:auto 1fr;min-height:100vh;min-height:100dvh;margin:0;background:linear-gradient(160deg,var(--g),var(--g2));color:#101418;font:400 1rem/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow-wrap:break-word}
.nf-console{--m:#4A55A2;--a:#363E77;--g:#F5F7FF;--g2:#F8F5FF;--s:#E3E8FF;--d:#A6AED6}
.nf *{box-sizing:border-box}
.nf-side{display:grid;gap:8px;justify-items:center;padding:16px 16px 0}
.nf-brand{display:flex;align-items:center;gap:10px;justify-self:start;margin:0;font-size:1.125rem;font-weight:600;letter-spacing:-.01em}
.nf-logo{flex:none;width:32px;height:32px}
.nf-mark{flex:none;width:32px;height:32px;padding:7px;border-radius:8px;background:linear-gradient(150deg,var(--m) 40%,#734FB1);color:#FFF}
.nf-art{display:block;width:min(240px,70vw);height:auto}
.nf-main{fill:var(--m)}.nf-mid{fill:var(--d)}.nf-soft{fill:var(--s)}.nf-light{fill:#FFF;fill-opacity:.55}.nf-paper{fill:#FFF}.nf-way{stroke:var(--m);stroke-width:3;stroke-dasharray:2 7;stroke-linecap:round}
.nf-panel{display:grid;align-content:start;padding:32px 16px;background:#FFF}
.nf-body{width:100%;max-width:26rem;margin:0 auto}
.nf h1{margin:0;font-size:1.75rem;line-height:1.25;font-weight:700;letter-spacing:-.02em;text-wrap:balance}
.nf-text{margin:12px 0 0;color:#585E67;text-wrap:pretty}
.nf-link{display:inline-flex;align-items:center;justify-content:center;min-height:44px;margin-top:24px;padding:8px 20px;border-radius:8px;background:var(--m);color:#FFF;font-weight:600;text-align:center;text-decoration:none}
.nf-link:active{background:var(--a)}
@media(hover:hover){.nf-link:hover{background:var(--a)}}
.nf-link:focus-visible{outline:2px solid var(--m);outline-offset:2px}
@media(min-width:700px){.nf{padding:0 8px 8px}.nf-side{padding:24px 24px 0}.nf-panel{padding-top:48px;border-radius:14px;box-shadow:0 0 0 .5px rgb(16 60 74/.12),0 1px 3px rgb(16 60 74/.08),0 10px 30px rgb(16 60 74/.07)}}
@media(min-width:1024px){.nf{grid-template:minmax(0,1fr)/42fr 58fr;padding:8px 8px 8px 0}.nf-side{grid-template-rows:auto 1fr;padding:24px 32px 56px}.nf-art{grid-row:2;align-self:center;width:min(440px,100%)}.nf-panel{align-content:center;padding-top:32px}}
.nf-calm{align-content:center;grid-template-rows:auto auto;gap:24px;padding:32px 24px}.nf-calm .nf-side,.nf-calm .nf-panel{padding:0;background:none;box-shadow:none}.nf-calm .nf-art{width:min(180px,48vw)}.nf-calm .nf-body{text-align:center}
@media(min-width:900px){.nf-calm{grid-template:auto/minmax(0,320px) minmax(0,26rem);justify-content:center;align-items:center;gap:56px}.nf-calm .nf-side{display:block}.nf-calm .nf-art{width:100%}.nf-calm .nf-body{margin:0;text-align:left}}
@media(max-height:560px) and (max-width:1023px){.nf-art{display:none}}
@media(forced-colors:active){.nf-art{display:none}.nf-link{border:1px solid ButtonText}}
@media print{.nf-art,.nf-link{display:none}}`;

/** The page's body, for the proxy's document and for the not-found files of Next. Constant text only: nothing of the request goes in. */
export function notFoundBody(host: Page): string {
  const c = COPY[host];
  return `<main class="nf${c.console ? " nf-console" : host === "site" ? " nf-site" : host === "booking" || host === "busy" || host === "clinic" ? " nf-calm" : ""}"><div class="nf-side">${c.brand ? `<p class="nf-brand">${c.console ? SHIELD : FLOWER}${c.brand}</p>` : ""}${NOT_FOUND_SCENE}</div><div class="nf-panel"><div class="nf-body"><h1>${c.title}</h1><p class="nf-text">${c.text}</p>${c.link ? `<a class="nf-link" href="${c.link.href}">${c.link.label}</a>` : ""}</div></div></main>`;
}

export function notFoundDocument(host: Page, nonce: string): string {
  const c = COPY[host];
  return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="color-scheme" content="only light"><meta name="theme-color" content="${c.console ? "#F5F7FF" : "#F0FAFE"}"><title>${c.title}${c.brand ? ` · ${c.brand}` : ""}</title><style nonce="${nonce}">body{margin:0}${NOT_FOUND_CSS}</style></head><body>${notFoundBody(host)}</body></html>`;
}
