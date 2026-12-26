// The words and sums of Perkembangan (CF-8). A line is one field of one template: two templates never share a line, also when their fields have one name.
export const RESULT = { better: "Membaik", same: "Tetap", worse: "Memburuk" } as const;
export type Result = keyof typeof RESULT;
type Base = { id: string; at: string; on: string };
export type Measured = Base & { doctor: string; branch: string; template: string; values: Record<string, unknown> };
export type Evaluation = Base & { plan_id: string; title: string; stage: number; result: Result; next_step: string; doctor: string; branch: string };
export type StageGiven = { plan_id: string; title: string; stage: number; last_at: string; finished: boolean; due: boolean };
export type Done = Base & { name: string; branch: string; stage?: number };
export type Progress = {
  role: string; patient: { name: string; mrn: string }; timezone: string; elsewhere: boolean;
  treatments: Done[]; products: Done[]; skin: (Base & { chips: string[]; by: string })[];
  /** Absent for a BC. */
  exams?: Measured[]; evaluations?: Evaluation[]; stages?: StageGiven[];
};

export type FieldRule = { key: string; label: string; numeric?: boolean; options?: string[] };
export type Series = { id: string; template: string; label: string; kind: "number" | "word"; points: { id: string; on: string; value: number | string; doctor: string }[] };

/** One series per template and field, oldest first, only with a value. An examination can hold several templates (0612); no two of them share a measure's name. The skin type and the area are facts and no measure of change. */
export function seriesOf(exams: readonly Measured[], fields: Record<string, readonly FieldRule[]>): Series[] {
  const out: Series[] = [];
  for (const [template, list] of Object.entries(fields)) {
    for (const f of list) {
      if (f.key === "fitzpatrick" || f.key === "area") continue;
      const kind = f.numeric || f.options?.every((o) => /^\d+$/.test(o)) ? "number" : "word";
      const points = exams.flatMap((e) => {
        const raw = e.values[f.key];
        if (raw === undefined || raw === null || raw === "") return [];
        const value = kind === "number" ? Number(raw) : String(raw);
        return kind === "number" && !Number.isFinite(value) ? [] : [{ id: e.id, on: e.on, value, doctor: e.doctor }];
      });
      if (points.length > 0) out.push({ id: `${template}.${f.key}`, template, label: f.label, kind, points });
    }
  }
  return out;
}

/** What happened, newest day first; what is of one day and one name is said once with its count. */
export type Happened = { on: string; treatments: string[]; products: string[]; evaluations: Evaluation[]; skin: string[] };
const counted = (names: string[]) => [...new Set(names)].map((n) => { const k = names.filter((x) => x === n).length; return k > 1 ? `${n} (${k} kali)` : n; });
export function happened(p: Progress, chip: (c: string) => string): Happened[] {
  const days = [...new Set([...p.treatments, ...p.products, ...p.skin, ...(p.evaluations ?? [])].map((x) => x.on))].sort().reverse();
  return days.map((on) => ({
    on, treatments: counted(p.treatments.filter((x) => x.on === on).map((x) => x.name)), products: counted(p.products.filter((x) => x.on === on).map((x) => x.name)),
    evaluations: (p.evaluations ?? []).filter((x) => x.on === on), skin: [...new Set(p.skin.filter((x) => x.on === on).flatMap((x) => x.chips))].map(chip),
  }));
}
/** What was done or taken home after the day of one photo up to the day of the next. A treatment of the first photo's own day counts too: the photo is mostly taken before it. */
export const between = (p: Pick<Progress, "treatments" | "products">, from: string, to: string): string[] => {
  const inside = (x: Base) => (from === to ? x.on === to : x.on >= from && x.on < to);
  return counted([...p.treatments.filter(inside), ...p.products.filter(inside)].map((x) => x.name));
};
/** The newest word about a stage. */
export const lastEvaluation = (p: Progress, plan: string, stage: number) => (p.evaluations ?? []).filter((e) => e.plan_id === plan && e.stage === stage).at(-1);
