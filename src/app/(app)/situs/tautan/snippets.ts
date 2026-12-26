// The booking link and the HTML of a booking button a clinic puts on its own site (CLINIC-SITE.md 9.2). A plain <a>: no script, no iframe, nothing that
// loads from us or follows the visitor. The clinic's colour is the one the public site may use (readableAccent), so the white word can be read.
export type LinkChoice = { branch?: string; treatment?: string };
export const ownSiteLink = (origin: string, c: LinkChoice): string =>
  `${origin}/booking?${new URLSearchParams({ ...(c.treatment && { layanan: c.treatment }), ...(c.branch && { cabang: c.branch }), sumber: "web" })}`;

const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
export const BUTTON_WORD = "Buat Janji";
const SHAPE = "display:inline-block;padding:14px 24px;border-radius:8px;color:#fff;font:600 16px/1.25 system-ui,sans-serif;text-decoration:none";
/** `floating`: stays at the lower right while the visitor scrolls. */
export const buttonHtml = (url: string, accent: string, floating: boolean): string =>
  `<a href="${attr(url)}" target="_blank" rel="noopener" style="${SHAPE};background:${attr(accent)}${floating ? ";position:fixed;right:16px;bottom:16px;z-index:1000;box-shadow:0 2px 8px rgba(0,0,0,.2)" : ""}">${BUTTON_WORD}</a>`;
