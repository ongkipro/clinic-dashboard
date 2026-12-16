// HYG-AUDIT-104, local presentation demo only: the pure, deterministic plan of the history the local layer writes day by day
// (history.ts runs it through the application's writers under the demo clock). No I/O: the same input always gives the same
// plan, every step of a day falls inside its branch's opening window in time order, and days only move forward
// (tests/demo/seed.test.ts checks all three).

export type Shift = { branch: string; opens: string; closes: string };
export type Pay = "cash" | "qris" | "transfer" | "edc" | "balance" | "package";
export type PlannedVisit = {
  at: string;
  service: string;
  product: string | null;
  pay: Pay;
  newPatient: boolean;
  // receivable: billed and left (partly) open as piutang; refund: paid, then a product returned and refunded the same day.
  outcome: "paid" | "receivable" | "refund";
  survey: boolean;
};
export type BranchDay = {
  branch: string;
  visits: PlannedVisit[];
  bookAhead: { at: string; daysAhead: number; service: string }[];
  // Bookings due this day: share cancelled the day before, share not showing up (taken in booking order, deterministically).
  cancelEvery: number;
  noShowEvery: number;
  packageSale: { at: string; pkg: string } | null;
  topUp: { at: string; amount: number } | null;
  expense: { at: string; category: "ops" | "util"; amount: number; description: string } | null;
  purchase: { at: string } | null;
  complaint: { at: string } | null;
  close: string;
};
export type PlanDay = { ymd: string; dense: boolean; monthStart: boolean; weekStart: boolean; branches: BranchDay[]; leads: number };
export type PlanInput = {
  start: string; // first history day (the base seed's day)
  end: string; // last day planned (inclusive)
  denseFrom: string; // daily operations from this day; before it, sparse
  shifts: Shift[];
  seed: number;
  scale?: number; // volume multiplier (other brands run lighter)
  services?: string[];
};

// mulberry32: a tiny seeded PRNG, so the plan never depends on Math.random.
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

export const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const toHhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export function addDays(ymd: string, days: number): string {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
const weekday = (ymd: string) => new Date(`${ymd}T00:00:00Z`).getUTCDay(); // 0 = Sunday

// Beauty clinics run fuller at the weekend.
const WALK_INS = [5, 3, 3, 4, 4, 5, 6];
const SERVICE_MIX: [string, number][] = [
  ["SVC-FAC-GLOW", 20],
  ["SVC-FAC-HYDRA", 18],
  ["SVC-FAC-ACNE", 12],
  ["SVC-PEEL-BRIGHT", 10],
  ["SVC-PEEL-ACNE", 6],
  ["SVC-LASER-PICO", 8],
  ["SVC-LASER-TONE", 6],
  ["SVC-INJ-BOOSTER", 5],
  ["SVC-INJ-FILLER", 3],
  ["SVC-INJ-BOTOX", 4],
  ["SVC-RF-LIFT", 4],
  ["SVC-KONSUL", 4],
];
const PRODUCTS = ["PRD-SUN-50", "PRD-SERUM-C", "PRD-WASH-G"];
const PAY_MIX: [Pay, number][] = [
  ["cash", 30],
  ["qris", 22],
  ["transfer", 14],
  ["edc", 16],
  ["balance", 8],
  ["package", 10],
];
const PACKAGES = ["PKG-GLOW-5", "PKG-PEEL-4", "PKG-LASER-3"];

function pick<T>(r: () => number, mix: [T, number][]): T {
  const total = mix.reduce((s, [, w]) => s + w, 0);
  let x = r() * total;
  for (const [v, w] of mix) {
    x -= w;
    if (x < 0) return v;
  }
  return mix[mix.length - 1][0];
}

// `count` distinct times inside [from, to), in order, on a 5-minute grid.
function times(r: () => number, from: number, to: number, count: number): string[] {
  const out = new Set<number>();
  const span = Math.max(1, Math.floor((to - from) / 5));
  for (let guard = 0; out.size < Math.min(count, span) && guard < count * 20; guard++) out.add(from + Math.floor(r() * span) * 5);
  return [...out].sort((a, b) => a - b).map(toHhmm);
}

export function planHistory(input: PlanInput): PlanDay[] {
  const scale = input.scale ?? 1;
  const mix = input.services ? SERVICE_MIX.filter(([c]) => input.services!.includes(c)) : SERVICE_MIX;
  const days: PlanDay[] = [];
  for (let ymd = input.start; ymd <= input.end; ymd = addDays(ymd, 1)) {
    const dense = ymd >= input.denseFrom;
    const dow = weekday(ymd);
    const branches: BranchDay[] = [];
    for (const sh of input.shifts) {
      const r = prng(hash(`${input.seed}|${ymd}|${sh.branch}`));
      const opens = toMin(sh.opens);
      const closes = toMin(sh.closes);
      // Visits start at least 75 minutes before closing, so each one ends inside the shift.
      const lastStart = closes - 75;
      const sparseDay = !dense && r() < 0.55;
      const n = lastStart <= opens ? 0 : dense ? Math.max(1, Math.round(WALK_INS[dow] * scale + (r() - 0.5) * 2)) : sparseDay ? 1 : 0;
      const visitTimes = times(r, opens + 10, Math.max(opens + 15, lastStart), n);
      const visits: PlannedVisit[] = visitTimes.map((at) => {
        const service = pick(r, mix);
        const pay = pick(r, PAY_MIX);
        const roll = r();
        return {
          at,
          service,
          product: r() < 0.3 ? PRODUCTS[Math.floor(r() * PRODUCTS.length)] : null,
          pay,
          newPatient: r() < (dense ? 0.35 : 0.6),
          outcome: roll < (dense ? 0.04 : 0.25) ? "receivable" : roll > 0.985 ? "refund" : "paid",
          survey: r() < 0.4,
        };
      });
      const inShift = (m: number) => toHhmm(Math.min(Math.max(m, opens + 5), Math.max(opens + 5, closes - 10)));
      const bookAhead = dense
        ? times(r, opens + 5, Math.max(opens + 10, closes - 20), Math.round((2 + Math.floor(r() * 2)) * scale)).map((at) => ({
            at,
            daysAhead: 1 + Math.floor(r() * 7),
            service: pick(r, mix),
          }))
        : [];
      const late = (m: number) => (closes - m > opens ? inShift(closes - m) : null);
      const at = (frac: number) => inShift(opens + Math.floor((closes - opens) * frac));
      const day: BranchDay = {
        branch: sh.branch,
        visits,
        bookAhead,
        cancelEvery: 9,
        noShowEvery: 12,
        packageSale: dense && r() < 0.28 * scale ? { at: at(0.35), pkg: PACKAGES[Math.floor(r() * PACKAGES.length)] } : null,
        topUp: dense && r() < 0.2 * scale ? { at: at(0.45), amount: [500_000, 1_000_000, 2_000_000][Math.floor(r() * 3)] } : null,
        expense:
          dow === 2
            ? { at: at(0.2), category: "util", amount: 300_000 + Math.floor(r() * 20) * 25_000, description: "Tagihan listrik dan internet mingguan" }
            : dow === 5
              ? { at: at(0.25), category: "ops", amount: 150_000 + Math.floor(r() * 16) * 25_000, description: "Perlengkapan habis pakai cabang" }
              : null,
        purchase: dow === 1 && dense ? { at: at(0.15) } : null,
        complaint: dense && r() < 0.05 ? { at: at(0.6) } : null,
        close: late(15) ?? toHhmm(closes),
      };
      branches.push(day);
    }
    days.push({ ymd, dense, monthStart: ymd.endsWith("-01") || ymd === input.start, weekStart: dow === 1 || ymd === input.start, branches, leads: dense ? Math.floor(prng(hash(`${input.seed}|${ymd}|leads`))() * 3) : 0 });
  }
  return days;
}

// The plan's steps of one day in the order the runner executes them, with each step's minute of the day: the property the
// demo clock relies on (time order inside a day, days in order).
export function timeline(day: PlanDay): { min: number; branch: string; what: string }[] {
  const out: { min: number; branch: string; what: string }[] = [];
  for (const b of day.branches) {
    for (const v of b.visits) out.push({ min: toMin(v.at), branch: b.branch, what: `visit ${v.service}` });
    for (const x of b.bookAhead) out.push({ min: toMin(x.at), branch: b.branch, what: `book +${x.daysAhead}` });
    for (const [k, x] of [["package", b.packageSale], ["topup", b.topUp], ["expense", b.expense], ["purchase", b.purchase], ["complaint", b.complaint]] as const) {
      if (x) out.push({ min: toMin(x.at), branch: b.branch, what: k });
    }
    out.push({ min: toMin(b.close), branch: b.branch, what: "close" });
  }
  return out.sort((a, b) => a.min - b.min || a.what.localeCompare(b.what));
}
