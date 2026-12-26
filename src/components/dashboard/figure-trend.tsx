// The small drawing at the foot of a figure card, in the figure's colour: the run of its last periods, or its parts as one split bar.
// Decoration: the numbers stand in the chart, its table or the quick detail. A run needs two real periods; it starts with the first one that
// had a value, because the weeks before a clinic opened are no periods of it. Not on a phone. Server component.
const H = 28;

type Pt = readonly [number, number];
// Monotone cubic: no peak between two periods that was not there.
function curve(p: readonly Pt[]): string {
  const n = p.length;
  if (n === 1) return `M${p[0][0]} ${p[0][1]}h.01`;
  const slope = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (q[0] - p[i][0]));
  const at = p.map((_, i) => (i === 0 ? slope[0] : i === n - 1 ? slope[n - 2] : slope[i - 1] * slope[i] <= 0 ? 0 : 2 / (1 / slope[i - 1] + 1 / slope[i])));
  const f = (v: number) => v.toFixed(1);
  return p.reduce((d, [x, y], i) => {
    if (i === 0) return `M${f(x)} ${f(y)}`;
    const [px, py] = p[i - 1], third = (x - px) / 3;
    return `${d}C${f(px + third)} ${f(py + at[i - 1] * third)} ${f(x - third)} ${f(y - at[i] * third)} ${f(x)} ${f(y)}`;
  }, "");
}

/** The periods from the first one with a value on: what came before is not a period of this clinic. */
export function realPeriods(values: readonly (number | null)[]): readonly (number | null)[] {
  const first = values.findIndex((v) => v !== null && v !== 0);
  return first < 0 ? [] : values.slice(first);
}

export function FigureTrend({ id, values }: { id: string; values: readonly (number | null)[] }) {
  const run = realPeriods(values);
  const known = run.filter((v) => v !== null);
  if (known.length < 2) return <p data-trend="soon" className="figure-foot m-0 text-xs text-muted-foreground">Tren tampil mulai periode kedua.</p>;
  const lo = Math.min(0, ...known), hi = Math.max(0, ...known);
  const x = (i: number) => (i * 100) / (run.length - 1);
  const y = (v: number) => H - 4 - ((v - lo) / (hi - lo)) * (H - 8);
  // a period without an answer breaks the line, as in the chart
  const parts: Pt[][] = [[]];
  run.forEach((v, i) => (v === null ? parts.push([]) : parts[parts.length - 1].push([x(i), y(v)])));
  const lines = parts.filter((p) => p.length > 0);
  const last = run[run.length - 1];
  const end = last === null ? null : `M100 ${y(last).toFixed(1)}h.01`;
  return (
    <svg data-trend="line" viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" aria-hidden="true" className="figure-foot figure-line">
      <defs><linearGradient id={`arus-${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--c)" stopOpacity="0.34" /><stop offset="1" stopColor="var(--c)" stopOpacity="0" /></linearGradient></defs>
      {lines.map((p) => <path key={p[0][0]} className="figure-wash" d={`${curve(p)}V${H}H${p[0][0].toFixed(1)}Z`} fill={`url(#arus-${id})`} />)}
      {lines.map((p) => <path key={p[0][0]} className="figure-stroke" d={curve(p)} />)}
      {end && <><path className="figure-end figure-ring" d={end} /><path className="figure-end figure-gap" d={end} /><path className="figure-end" d={end} /></>}
    </svg>
  );
}

export function FigureShares({ values }: { values: readonly number[] }) {
  return (
    <span data-trend="shares" aria-hidden="true" className="figure-foot figure-shares">
      {values.map((v, i) => <i key={i} data-has={v > 0 || undefined} style={v > 0 ? { flexGrow: v } : undefined} />)}
    </span>
  );
}
