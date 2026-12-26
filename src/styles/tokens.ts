// DESIGN.md tokens as data (UI-1, UI-2, D-14..D-16). tokens.css holds the same values; tests/ui/tokens.test.ts keeps the two
// equal. Light appearance only. FIXED is the same for every clinic; derive() computes what follows the clinic's accent with the
// arithmetic of tokens.css, so contrast can be proven for every accent without a browser.
export type Hex = `#${string}`;

export { SUBJECT_CLASS, type Subject } from "./subject.ts";
import type { Subject } from "./subject.ts";

const FIXED = {
  bg: "#FFFFFF",
  surface: "#FFFFFF",
  label: "#101418",
  label2: "#585E67",
  label3: "#7F848C", // disabled text and the outline of a step not started, never information
  controlBorder: "#7F848C",
  controlBorderHover: "#484D55",
  tint: "#0A6E86",
  onTint: "#FFFFFF",
  danger: "#B42525",
  dangerSoft: "#FCEBE9",
  dangerPressed: "#F8DCD9", // hover fill of the destructive button
  dangerActive: "#F5D2CE", // pressed fill
  warning: "#8A5200",
  warningSoft: "#FDEDC0",
  success: "#276B3C",
  successSoft: "#E8F3E9",
  neutral: "#4A4F58", // also --locked and --support
  neutralSoft: "#F3F5F8", // also --locked-soft
  badge: "#C2152A",
} as const;

// Bar glass over black content, worst case (DESIGN.md Materials).
export const BAR_GLASS_OVER_BLACK = "#EBEBEB";

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function parseHex(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new TypeError(`not a #RRGGBB colour: ${hex}`);
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function toHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

// WCAG 2.x relative luminance and contrast ratio.
export function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// The accent blended in sRGB over black or white: the same arithmetic as color-mix(in srgb, …) in tokens.css.
const blend = (accent: string, share: number, over: 0 | 255) =>
  toHex(parseHex(accent).map((v) => v * share + over * (1 - share)) as [number, number, number]);

// A filled button gets darker, never lighter: hover 12%, pressed 26%, so white text keeps at least the accent's own contrast.
export const pressedOf = (accent: string) => blend(accent, 0.88, 0);
export const activeOf = (accent: string) => blend(accent, 0.74, 0);
// The accent at 12% over white: a ground of the accent rule below, not a colour of the app any more.
export const softOf = (accent: string) => blend(accent, 0.12, 255);

// OKLab, as CSS Color 4 defines it. Out-of-range channels are clipped, as the browser does when it paints on sRGB.
type Triple = [number, number, number];
const gamma = (c: number) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const mod360 = (a: number) => ((a % 360) + 360) % 360;

function toLab(hex: string): Triple {
  const [r, g, b] = parseHex(hex).map(channel);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromLab([L, a, b]: Triple): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return toHex(
    [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ].map((v) => gamma(Math.min(1, Math.max(0, v)))) as Triple,
  );
}

const labOf = (L: number, C: number, h: number): Triple => [L, C * Math.cos((h * Math.PI) / 180), C * Math.sin((h * Math.PI) / 180)];
const fromLch = (L: number, C: number, h: number) => fromLab(labOf(L, C, h));

export function toLch(hex: string): { l: number; c: number; h: number } {
  const [l, a, b] = toLab(hex);
  return { l, c: Math.hypot(a, b), h: mod360((Math.atan2(b, a) * 180) / Math.PI) };
}

const mixLab = (x: Triple, share: number, over: string) => {
  const y = toLab(over);
  return fromLab(x.map((v, i) => v * share + y[i] * (1 - share)) as Triple);
};

/** Distance of two colours, OKLab x 100. */
export function distance(a: string, b: string): number {
  const [x, y] = [toLab(a), toLab(b)];
  return 100 * Math.hypot(...x.map((v, i) => v - y[i]));
}

/** The hue every pale surface stands on: the accent's own from teal to violet, else a cool one (268), so never beige, pink or grey. */
export function groundHue(accent: string): number {
  const { c, h } = toLch(accent);
  const warm = Math.abs(mod360(h - 77.5 + 180) - 180) < 97.5;
  return warm || c <= 0.04 ? 268 : h;
}

/** The hues of the three companions for one accent. One that would stand beside the accent moves to 205. */
export function companionHues(accent: string): Record<Exclude<Subject, "main">, number> {
  const { c, h } = toLch(accent);
  const near = (hue: number, half: number) => c > 0.04 && Math.abs(mod360(h - hue + 180) - 180) < half;
  return { office: near(256, 21) ? 205 : 256, care: near(298, 21) ? 205 : 298, goods: near(345.5, 26.5) ? 205 : 340 };
}

// Everything of tokens.css that follows the accent, under its token name (--glow has two ends).
export function derive(accent: string) {
  const gh = groundHue(accent);
  const hue = companionHues(accent);
  const pale = (L: number, C: number, turn = 0) => fromLch(L, C, gh + turn);
  // Hue 205 at this chroma lies outside sRGB. What is mixed from it is mixed before it is clipped, as in the browser.
  const ink = (h: number) => labOf(0.515, 0.15, h);
  const tintSoft = pale(0.946, 0.036);
  const sidebarHover = pale(0.97, 0.016);
  return {
    bgGrouped: pale(0.979, 0.012),
    frame2: pale(0.977, 0.012, 45),
    sidebarHover,
    pressed: pale(0.93, 0.034),
    surface2: pale(0.962, 0.016),
    separator: pale(0.915, 0.015), // decorative
    tintSoft,
    tintSelectHover: pale(0.922, 0.048),
    tintSelectActive: pale(0.89, 0.06),
    tintDone: pale(0.9, 0.052),
    glow1: pale(0.948, 0.034),
    glow2: pale(0.952, 0.026, 45),
    tintInk: mixLab(toLab(accent), 0.8, "#000000"),
    tintPressed: pressedOf(accent),
    tintActive: activeOf(accent),
    sMain: accent,
    sOffice: fromLab(ink(hue.office)),
    sCare: fromLab(ink(hue.care)),
    sGoods: fromLab(ink(hue.goods)),
    // On an element of a subject: its soft tile, the foot of its card, the light end of its solid tile.
    mainSoft: tintSoft,
    officeSoft: fromLch(0.93, 0.042, hue.office),
    careSoft: fromLch(0.93, 0.042, hue.care),
    goodsSoft: fromLch(0.93, 0.042, hue.goods),
    mainFoot: sidebarHover,
    officeFoot: fromLch(0.965, 0.02, hue.office),
    careFoot: fromLch(0.965, 0.02, hue.care),
    goodsFoot: fromLch(0.965, 0.02, hue.goods),
    mainLit: mixLab(toLab(accent), 0.86, "#FFFFFF"),
    officeLit: mixLab(ink(hue.office), 0.86, "#FFFFFF"),
    careLit: mixLab(ink(hue.care), 0.86, "#FFFFFF"),
    goodsLit: mixLab(ink(hue.goods), 0.86, "#FFFFFF"),
  };
}

/** Every colour for the default accent. The accent-derived ones are also the plain fallback in tokens.css. */
export const COLORS = { ...FIXED, ...derive(FIXED.tint) };

// Round initials: [ink, fill]. Three cool pairs that only tell neighbours apart (--p, --ps of .p1 to .p3).
export const PEOPLE = [["#0A5566", "#D3F1FA"], ["#264A8E", "#DFEAFF"], ["#503D88", "#EAE5FF"]] as const;

// Every text and boundary pair the design uses (UI-1): [foreground, background, floor].
// 4.5 for text under 18 px, 3 for UI boundaries, icons and chart marks.
export type TokenName = keyof typeof COLORS | "barGlass";
const SUBJECTS = ["main", "office", "care", "goods"] as const;
const on = (fg: TokenName, grounds: readonly TokenName[], floor: number) => grounds.map((g): [TokenName, TokenName, number] => [fg, g, floor]);
const PALE = ["bg", "bgGrouped", "frame2", "sidebarHover", "pressed", "surface2", "glow1", "glow2"] as const;
export const PAIRS: [TokenName, TokenName, number][] = [
  ...on("label", [...PALE, "tintSoft", "tintSelectHover", "tintSelectActive"], 4.5),
  ...on("label2", [...PALE, "tintSoft", "barGlass"], 4.5),
  ...on("label3", ["bg", "bgGrouped"], 3), // outline of a visit step not started
  ...on("controlBorder", ["bg", "bgGrouped", "surface2"], 3),
  ["controlBorderHover", "bg", 3],
  ...on("tint", ["bg", "bgGrouped", "frame2", "sidebarHover", "surface2", "tintSoft", "glow1", "glow2", "barGlass"], 4.5),
  ...on("tint", ["pressed", "tintDone"], 3), // icon of a pressed row, check of a finished step: text there is tint-ink
  ...on("tintInk", ["bg", "bgGrouped", "sidebarHover", "pressed", "surface2", "tintSoft", "tintSelectHover", "tintSelectActive"], 4.5),
  ...on("tintActive", ["bg", "pressed", "tintSoft", "tintSelectHover", "tintSelectActive"], 4.5),
  ...on("onTint", ["tint", "tintPressed", "tintActive", "badge"], 4.5),
  ...on("danger", ["bg", "bgGrouped", "dangerSoft", "dangerPressed", "dangerActive"], 4.5),
  ...on("warning", ["bg", "bgGrouped", "warningSoft"], 4.5),
  ...on("success", ["bg", "bgGrouped", "successSoft"], 4.5),
  ...on("neutral", ["bg", "bgGrouped", "surface2", "neutralSoft"], 4.5),
  ...SUBJECTS.flatMap((s): [TokenName, TokenName, number][] => {
    const own = `s${s[0].toUpperCase()}${s.slice(1)}` as TokenName;
    const foot = `${s}Foot` as TokenName;
    return [[own, "surface", 4.5], [own, `${s}Soft`, 3], ["onTint", `${s}Lit`, 3], ["label", foot, 4.5], ["label2", foot, 4.5], ["success", foot, 4.5], ["danger", foot, 4.5]];
  }),
];

// Resolves a name for one accent; `derived` saves the arithmetic when many names of one accent are read.
export function colorOf(name: TokenName, accent: string = COLORS.tint, derived: ReturnType<typeof derive> = derive(accent)): string {
  if (name === "barGlass") return BAR_GLASS_OVER_BLACK;
  if (name === "tint") return accent;
  return name in derived ? derived[name as keyof typeof derived] : COLORS[name];
}

// The frame of the accent rule. It stays #FAFAFA although the frame is tinted now, so no stored accent is refused later.
const RULE_FRAME = "#FAFAFA";

// UI-2: a tenant accent is accepted only if accent on white, on grouped, on its derived
// soft and on bar glass over black are each ≥ 4.5:1. A refusal names the failing pair
// and suggests the nearest darker shade that passes.
export type AccentCheck =
  | { ok: true; accent: string; soft: string }
  | { ok: false; failures: { against: string; ratio: number }[]; suggestion: string | null };

export function checkAccent(input: string): AccentCheck {
  const accent = toHex(parseHex(input.trim()));
  const failures = accentFailures(accent);
  if (failures.length === 0) return { ok: true, accent, soft: softOf(accent) };
  return { ok: false, failures, suggestion: darkerPassing(accent) };
}

function accentFailures(accent: string): { against: string; ratio: number }[] {
  const soft = softOf(accent);
  const checks: [string, string][] = [
    ["putih", COLORS.bg],
    ["latar grup", RULE_FRAME],
    ["warna lembut", soft],
    ["bar kaca", BAR_GLASS_OVER_BLACK],
  ];
  // Compare the exact ratio; round only for display (4.4985 must fail, not show as 4.50).
  return checks
    .map(([against, bg]) => ({ against, exact: contrast(accent, bg) }))
    .filter((c) => c.exact < 4.5)
    .map(({ against, exact }) => ({ against, ratio: Math.floor(exact * 100) / 100 }));
}

function darkerPassing(accent: string): string | null {
  const [r, g, b] = parseHex(accent);
  for (let f = 0.99; f > 0; f -= 0.01) {
    const c = toHex([r * f, g * f, b * f]);
    if (accentFailures(c).length === 0) return c;
  }
  return null;
}

/** The clinic's colour as the public site may use it: unchanged when text in it and on it can be read, else the nearest darker shade, else the product's.
    `changed`: the form says so and shows both. Used when saving AND when serving (colours stored before 0430 were never checked). */
export function readableAccent(input: string | null | undefined): { accent: string; changed: boolean } {
  if (!input || !/^#[0-9a-f]{6}$/i.test(input.trim())) return { accent: COLORS.tint, changed: false };
  const c = checkAccent(input);
  return c.ok ? { accent: c.accent, changed: false } : { accent: c.suggestion ?? COLORS.tint, changed: true };
}
