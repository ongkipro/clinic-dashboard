// Is any page of the demo empty? Signs in as every account of the credentials file (second factor included), opens every page of
// the role's menu, its tabs and one or two records of each kind, and reads what stands there. Only GET: nothing is changed by it
// (opening a record writes the access log, as it does for a person).
//   node scripts/demo/coverage.mjs <base url> <credentials.json> <out.json> [role ...]
// Exit 1 when a page fails, or when a list, tab or card says that it holds nothing and that line is not in coverage-empty.json (line -> why it is right).
import { createHmac } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";

const [base = "http://localhost:3200", file, out, ...only] = process.argv.slice(2);
if (!file || !out) {
  console.error("node scripts/demo/coverage.mjs <base url> <credentials.json> <out.json> [role ...]");
  process.exit(2);
}
const root = new URL(base);
const SLUG = "klinik-estetika-demo";
const { accounts } = JSON.parse(readFileSync(file, "utf8"));
const allowed = new URL("./coverage-empty.json", import.meta.url);
const fine = (existsSync(allowed) ? JSON.parse(readFileSync(allowed, "utf8")) : []).map((r) => ({ ...r, re: new RegExp(r.line, "i") }));

export function totp(secret, at = Date.now()) {
  let bits = "";
  for (const x of secret.replace(/=+$/, "").toUpperCase()) bits += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(x).toString(2).padStart(5, "0");
  const t = Buffer.alloc(8);
  t.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac("sha1", Buffer.from(bits.match(/.{8}/g).map((y) => parseInt(y, 2)))).update(t).digest();
  const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0");
}

/** One request with the Host of the surface (app, vendor, klinik ...); all of them live on one port of this computer. */
function ask(host, path, { method = "GET", jar = new Map(), body } = {}) {
  return new Promise((ok, no) => {
    const headers = { host, accept: "text/html", cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") };
    if (body) Object.assign(headers, { "content-type": "application/json", origin: `http://${host}`, "content-length": Buffer.byteLength(body) });
    const r = http.request({ host: "127.0.0.1", port: root.port, method, path, headers }, (res) => {
      for (const c of res.headers["set-cookie"] ?? []) {
        const [, k, v] = /^([^=]+)=([^;]*)/.exec(c);
        if (/max-age=0/i.test(c)) jar.delete(k);
        else jar.set(k, v);
      }
      const parts = [];
      res.on("data", (d) => parts.push(d));
      res.on("end", () => ok({ status: res.statusCode, to: res.headers.location, retry: res.headers["retry-after"] ?? res.headers["x-retry-after"], type: res.headers["content-type"] ?? "", text: Buffer.concat(parts).toString("utf8") }));
      res.on("error", no);
    });
    r.setTimeout(60_000, () => r.destroy(new Error("timeout")));
    r.on("error", no);
    r.end(body);
  });
}

async function signIn(a) {
  const vendor = /^(platform|vendor)_/.test(a.role);
  const host = vendor ? `vendor.${root.host}` : root.host;
  const api = vendor ? "/vendor/api/auth" : "/api/auth";
  const jar = new Map();
  // The sign-in counts attempts per address: a run over twenty accounts waits its turn, as twenty people at one desk would.
  let r;
  for (let n = 0; ; n++) {
    r = await ask(host, `${api}/sign-in/email`, { method: "POST", jar, body: JSON.stringify({ email: a.email, password: a.password }) });
    if (r.status !== 429 || n === 12) break;
    await new Promise((f) => setTimeout(f, 1000 * Math.min(60, Number(r.retry) || 15)));
  }
  if (r.status !== 200) throw new Error(`sign-in answered ${r.status}`);
  if (JSON.parse(r.text).twoFactorRedirect) {
    const v = await ask(host, `${api}/two-factor/verify-totp`, { method: "POST", jar, body: JSON.stringify({ code: totp(a.totpSecret) }) });
    if (v.status !== 200) throw new Error(`second factor answered ${v.status}`);
  }
  return { host, jar, vendor };
}

const decode = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/** The address without its records and dates: one page of the app. */
export function pattern(href) {
  const u = new URL(href, "http://x");
  const path = u.pathname.replace(UUID, "[id]");
  const q = [...u.searchParams].filter(([k, v]) => v && !/^(dari|kembali|asal|from|ref|hal|halaman|page|q|sort|urut|jam|mulai|sampai)$/.test(k)).map(([k, v]) => `${k}=${/^\d{4}-\d\d(-\d\d)?$/.test(v) ? "[tgl]" : /^\d{4}-[12]$/.test(v) ? "[semester]" : v.replace(UUID, "[id]")}`).sort();
  return path + (q.length ? `?${q.join("&")}` : "");
}
const NOTHING = /^(belum ada|belum pernah|tidak ada|tak ada|belum terisi|belum dibuat|masih kosong|kosong|semua .{0,40}(selesai|beres|sudah)|data belum|nihil)\b/i;
const LATER = /diisi (saat|setelah)|belum dibuka|belum aktif/i;

export function read(html) {
  // Streamed parts stand in hidden boxes at the end of the document; scripts carry the same again.
  const bare = html.replace(/<(script|style|template|svg)\b[\s\S]*?<\/\1>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
  const at = bare.search(/<main\b/);
  const body = at < 0 ? bare : bare.slice(at);
  const rows = (body.match(/<tbody[\s\S]*?<\/tbody>/g) ?? []).reduce((n, t) => n + (t.match(/<tr\b/g) ?? []).length, 0);
  const items = (body.match(/<li\b/g) ?? []).length;
  const lines = decode(body.replace(/<\/?(b|strong|em|a|abbr|time|small|bdi|code)\b[^>]*>/gi, "").replace(/<[^>]+>/g, "\n")).split("\n").map((s) => s.trim()).filter(Boolean);
  const links = [...bare.matchAll(/<a\b[^>]*?\bhref="([^"]+)"/g)].map((m) => decode(m[1])).filter((h) => h.startsWith("/") && !h.startsWith("//"));
  const title = decode(/<h1\b[^>]*>([\s\S]*?)<\/h1>/.exec(bare)?.[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() ?? "");
  return { rows, items, title, links, empty: [...new Set(lines.filter((l) => NOTHING.test(l) || LATER.test(l)))].slice(0, 12), chars: lines.join(" ").length,
    refused: lines.some((l) => /^Anda tidak memiliki akses/.test(l)), broken: lines.some((l) => /tidak bisa dimuat|gagal dimuat|Halaman tidak ditemukan/i.test(l)) };
}

const SKIP = /^\/(api|_next|media|icons?)\b|\.(pdf|csv|xlsx|png|webp|ico|webmanifest)$|\/(keluar|unduh|logout)\b/;
async function walk(role, host, jar, starts, inside, per = 2, most = 420) {
  const seen = new Map(), opened = new Set(), pages = [];
  const queue = starts.map((href) => ({ href, from: "" }));
  while (queue.length && pages.length < most) {
    const { href, from } = queue.shift();
    const clean = href.split("#")[0];
    const p = pattern(clean);
    if (opened.has(clean) || SKIP.test(p) || !inside(clean)) continue;
    // a page with a filter is a page of its own only as a tab or a state, and once
    if ((seen.get(p) ?? 0) >= (p.includes("[id]") ? per : 1)) continue;
    opened.add(clean);
    seen.set(p, (seen.get(p) ?? 0) + 1);
    let r;
    const t0 = Date.now();
    try {
      r = await ask(host, clean, { jar });
    } catch (e) {
      pages.push({ role, page: p, href: clean, from, status: 0, error: String(e.message) });
      continue;
    }
    if (r.status >= 300 && r.status < 400) {
      const to = new URL(r.to, `http://${host}`);
      pages.push({ role, page: p, href: clean, status: r.status, to: pattern(to.pathname + to.search) });
      if (/^\/(vendor\/)?(masuk|terkunci|verifikasi)/.test(to.pathname)) throw new Error(`${role}: signed out at ${p}`);
      queue.unshift({ href: to.pathname + to.search, from: p });
      continue;
    }
    if (!/text\/html/.test(r.type)) continue;
    const { links, ...got } = read(r.text);
    pages.push({ role, page: p, href: clean, from, status: r.status, ms: Date.now() - t0, ...got });
    for (const l of links) queue.push({ href: l, from: p });
  }
  return pages;
}

const all = [];
for (const a of accounts) {
  if (only.length && !only.includes(a.role)) continue;
  try {
    const s = await signIn(a);
    // The menu itself is in the first page; the role's home sends on to it.
    const pages = await walk(a.role, s.host, s.jar, s.vendor ? ["/vendor"] : ["/", "/saya"], (h) => (s.vendor ? h.startsWith("/vendor") : !h.startsWith("/klinikmu") && !h.startsWith("/vendor")));
    all.push(...pages);
    console.log(`${a.role}: ${pages.length} pages, ${pages.filter((p) => p.empty?.length).length} with an empty line`);
  } catch (e) {
    all.push({ role: a.role, page: "(masuk)", status: 0, error: String(e.message) });
    console.log(`${a.role}: ${e.message}`);
  }
}
if (!only.length || only.includes("situs")) {
  const pages = await walk("situs", `${SLUG}.klinik.${root.host}`, new Map(), ["/", "/booking"], () => true, 3);
  all.push(...pages);
  console.log(`situs: ${pages.length} pages`);
}

const bad = [];
for (const p of all) {
  if (p.status >= 400 || p.status === 0 || p.broken) bad.push({ ...p, why: p.error ?? `answered ${p.status}` });
  // One record may lack a part (a patient without an allergy); the kinds of record a review needs are counted by coverage-states.mjs.
  if (p.page.includes("[id]")) continue;
  for (const line of p.empty ?? []) {
    const ok = fine.find((f) => f.re.test(line) && (!f.page || p.page.startsWith(f.page)) && (!f.role || f.role.includes(p.role)));
    if (!ok) bad.push({ role: p.role, page: p.page, href: p.href, why: line });
  }
}
writeFileSync(out, JSON.stringify({ base, at: new Date().toISOString(), pages: all, bad }, null, 1));
console.log(`${all.length} pages, ${bad.length} empty or broken`);
process.exit(bad.length ? 1 : 0);
