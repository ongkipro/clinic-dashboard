// The share pictures of KlinikMu's own site (src/app/klinikmu/_share.ts), without a browser: each page has its own, 1200 x 630, it says only what the page
// says, and it is drawn from the site's own rooms. The words cannot be read back from a PNG, so digests.json holds what each file was drawn from.
// Draw again after a change, then look at the files: SITE_SHARE_WRITE=1 mise exec -- pnpm vitest run --maxWorkers=1 tests/public/site-share.test.ts
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AREAS } from "../../src/app/klinikmu/_areas";
import { KantorOwner, MejaDepan, MejaKasir, RakApotek, RuangTunggu } from "../../src/app/klinikmu/_rooms";
import { SHARE, SHARE_SIZE } from "../../src/app/klinikmu/_share";
import { type SitePath, siteMeta } from "../../src/app/klinikmu/_site";
import { SITE_PAGES } from "../../src/lib/hosts";
import { COLORS, parseHex, toHex } from "../../src/styles/tokens";

const blend = (hex: string, share: number, over: number) => toHex(parseHex(hex).map((v) => Math.round(v * share + over * (1 - share))) as [number, number, number]);

const DIR = "src/app/klinikmu/bagikan";
const TONE = { f1: COLORS.sMain, f2: COLORS.sOffice, f3: COLORS.sCare, f4: COLORS.sGoods };
type Tone = keyof typeof TONE;

// The room beside the title: the area's own, or one that fits the subject. Pages about the whole clinic show the house.
const OTHER: Partial<Record<SitePath, [ComponentType, Tone]>> = {
  "/situs-klinik": [RuangTunggu, "f3"], "/keamanan": [KantorOwner, "f1"], "/biaya": [MejaKasir, "f2"], "/cara-mulai": [RakApotek, "f4"],
  "/tanya-jawab": [RuangTunggu, "f3"], "/kontak": [MejaDepan, "f1"], "/kebijakan-privasi": [KantorOwner, "f1"], "/ajukan-demo": [MejaDepan, "f1"],
};

// The colours of .km-room (site.css) as fixed values: the renderer knows no custom properties.
function room(Art: ComponentType, tone: Tone, x: number, y: number, width: number): string {
  const c = TONE[tone];
  const paint: Record<string, string> = { "art-main": c, "art-mid": blend(c, 0.45, 255), "art-soft": blend(c, 0.2, 255), "art-tone": blend(c, 0.12, 255), "art-wall": blend(c, 0.07, 255), "art-ink": "#171717", surface: "#FFFFFF" };
  return renderToStaticMarkup(createElement(Art))
    .replace("<svg ", `<svg x="${x}" y="${y}" width="${width}" height="${width / 2}" `)
    .replace(/var\(--([a-z-]+)\)/g, (_, name: string) => paint[name] ?? expect.fail(`no colour for --${name}`))
    .replaceAll('class="km-light"', 'opacity=".75"');
}

function lines(title: string, most: number): string[] {
  const out = [""];
  for (const w of title.split(" ")) {
    const next = `${out.at(-1)} ${w}`.trim();
    if (next.length > most && out.at(-1) !== "") out.push(w);
    else out[out.length - 1] = next;
  }
  return out;
}

// Letters to a line: 16 always clears the drawing; these three titles break better at 18 and were looked at.
const ROOMY: SitePath[] = ["/fitur", "/fitur/pesan-pasien", "/kebijakan-privasi"];
const LINE = { home: "Untuk klinik dengan 1 sampai 5 cabang", other: "Sistem untuk klinik kecantikan" };
const FONT = `font-family="Noto Sans, Liberation Sans, sans-serif"`;
const MARK = readFileSync("src/lib/icons/app.svg", "utf8").replace("<svg ", '<svg x="64" y="60" width="64" height="64" ');

function draw(path: SitePath): string {
  const wall = blend(COLORS.tint, 0.82, 255);
  const area = AREAS.find((a) => a.href === path);
  const one = area ? ([area.Art, area.tone] as const) : OTHER[path];
  const [x, width] = [644, 484];
  const cell = (width - 12) / 2;
  const inside = one ? room(one[0], one[1], x + 4, 206, width - 8) : AREAS.map((a, i) => room(a.Art, a.tone, x + 4 + (i % 2) * (cell + 4), 130 + Math.floor(i / 2) * (cell / 2 + 4), cell)).join("");
  const [top, height] = one ? [202, (width - 8) / 2 + 8] : [126, (cell / 2) * 3 + 16];
  const text = lines(SHARE[path].title, ROOMY.includes(path) ? 18 : 16);
  const first = 330 - (text.length - 1) * 33;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SHARE_SIZE.width}" height="${SHARE_SIZE.height}" viewBox="0 0 1200 630"><defs><linearGradient id="g" x2="1" y2=".3"><stop stop-color="${COLORS.glow1}"/><stop offset="1" stop-color="${COLORS.glow2}"/></linearGradient></defs><rect width="1200" height="630" fill="url(#g)"/>${MARK}<text x="146" y="105" ${FONT} font-size="38" font-weight="700" fill="${COLORS.label}">KlinikMu</text>${text.map((t, i) => `<text x="64" y="${first + i * 66}" ${FONT} font-size="54" font-weight="700" fill="${COLORS.label}">${t}</text>`).join("")}<text x="64" y="566" ${FONT} font-size="28" fill="${COLORS.label2}">${path === "/" ? LINE.home : LINE.other}</text><rect x="${x - 14}" y="${top - 16}" width="${width + 28}" height="18" rx="8" fill="${wall}"/><rect x="${x}" y="${top}" width="${width}" height="${height}" fill="${wall}"/>${inside}<rect x="${x - 22}" y="${top + height}" width="${width + 44}" height="8" rx="4" fill="${COLORS.tintDone}"/></svg>`;
}

const fileOf = (path: SitePath) => String(SHARE[path].pic).split("/").pop()!; // vitest gives an imported picture as its path
const digest = (path: SitePath) => createHash("sha256").update(draw(path)).digest("hex");
const PAGE_FILE = (path: SitePath) =>
  path.startsWith("/fitur/") ? `src/app/klinikmu/fitur/_${fileOf(path).replace(".png", "")}.tsx` : `src/app/klinikmu${path === "/" ? "" : path}/page.tsx`;

if (process.env.SITE_SHARE_WRITE) {
  const sharp = createRequire(createRequire(import.meta.url).resolve("next/package.json"))("sharp");
  for (const p of SITE_PAGES) await sharp(Buffer.from(draw(p))).png({ palette: true, effort: 10 }).toFile(`${DIR}/${fileOf(p)}`);
  writeFileSync(`${DIR}/digests.json`, `${JSON.stringify(Object.fromEntries(SITE_PAGES.map((p) => [fileOf(p), digest(p)])), null, 2)}\n`);
}

describe("the share pictures of KlinikMu's site", () => {
  it("every page has its own picture of 1200 x 630, and no picture is left over", () => {
    expect(new Set(SITE_PAGES.map(fileOf)).size).toBe(SITE_PAGES.length);
    expect(readdirSync(DIR).filter((f) => f.endsWith(".png")).sort()).toEqual(SITE_PAGES.map(fileOf).sort());
    for (const p of SITE_PAGES) {
      const png = readFileSync(`${DIR}/${fileOf(p)}`);
      expect([p, png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([p, SHARE_SIZE.width, SHARE_SIZE.height]);
      expect(png.length).toBeLessThan(300_000); // WhatsApp shows no large picture
    }
  });
  it("the picture says the page's own title and a line the site says", () => {
    for (const p of SITE_PAGES) {
      expect(existsSync(PAGE_FILE(p))).toBe(true);
      expect(readFileSync(PAGE_FILE(p), "utf8")).toContain(SHARE[p].title);
    }
    expect(readFileSync("src/app/klinikmu/page.tsx", "utf8")).toContain(LINE.home);
    expect(readFileSync("src/app/klinikmu/tentang/page.tsx", "utf8")).toContain(LINE.other.replace("Sistem", "sistem"));
  });
  it("each file was drawn from today's title, room and colours", () => {
    expect(JSON.parse(readFileSync(`${DIR}/digests.json`, "utf8"))).toEqual(Object.fromEntries(SITE_PAGES.map((p) => [fileOf(p), digest(p)])));
  });
  it("Open Graph and Twitter name it, only where the site has an address", () => {
    const meta = siteMeta("/biaya", "T", "D", { SITE_HOST: "site.example.test" });
    const [image] = meta.openGraph?.images as { width: number; height: number; alt: string }[];
    expect(image).toMatchObject({ ...SHARE_SIZE, alt: SHARE["/biaya"].title });
    expect(meta.twitter).toMatchObject({ card: "summary_large_image", title: "T", description: "D", images: [image] });
    const off = siteMeta("/biaya", "T", "D", {});
    expect(off.openGraph?.images).toBeUndefined();
    expect(off.twitter).toBeUndefined();
  });
});
