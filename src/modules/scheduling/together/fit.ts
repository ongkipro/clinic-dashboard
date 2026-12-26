// Several services in one visit (FF-3): from the free starts of each service on a day, the times at which all of them fit one after another. Pure.
// Any order is tried unless the clinic wants days between two treatments (`apart`: "i>j" may not stand in this order, 0344). The patient waits at most
// WAIT minutes between two services; of all ways to start at a time the one that ends first wins, then the order in which the services were chosen.
export type FreeStart = { startsAt: Date; endsAt: Date; staff: string[] }; // staff: who can do it then, the one with the fewest appointments first
export type Part = { i: number; startsAt: Date; endsAt: Date; staff: string[] }; // i: which service; staff[0] is proposed
export type Fit = { startsAt: Date; endsAt: Date; parts: Part[] };
export const WAIT = 30;

export function orders(n: number, apart: ReadonlySet<string>): number[][] {
  const out: number[][] = [];
  const go = (done: number[]) => {
    if (done.length === n) { out.push(done); return; }
    for (let i = 0; i < n; i++) if (!done.includes(i) && !done.some((d) => apart.has(`${d}>${i}`))) go([...done, i]);
  };
  go([]);
  return out;
}

export function fits(free: readonly (readonly FreeStart[])[], apart: ReadonlySet<string> = new Set(), order?: number[][]): Fit[] {
  const best = new Map<number, Fit>();
  for (const o of order ?? orders(free.length, apart)) {
    // A service later in the visit may only be free after a short wait before an earlier one, so every start within the wait is tried.
    const go = (parts: Part[]) => {
      const end = parts[parts.length - 1].endsAt.getTime();
      if (parts.length === o.length) {
        const known = best.get(parts[0].startsAt.getTime());
        if (!known || end < known.endsAt.getTime()) best.set(parts[0].startsAt.getTime(), { startsAt: parts[0].startsAt, endsAt: parts[parts.length - 1].endsAt, parts });
        return;
      }
      const i = o[parts.length];
      for (const x of free[i]) {
        const at = x.startsAt.getTime();
        if (at >= end && at <= end + WAIT * 60_000) go([...parts, { i, ...x }]);
      }
    };
    for (const first of free[o[0]]) go([{ i: o[0], ...first }]);
  }
  return [...best.values()].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()).map((f) => ({ ...f, parts: samePerson(f.parts) }));
}

// One person for as many of the services as possible: the patient sees fewer faces. Who can do most of them comes first, else the order of the search.
function samePerson(parts: Part[]): Part[] {
  const n = (id: string) => parts.filter((p) => p.staff.includes(id)).length;
  return parts.map((p) => ({ ...p, staff: [...p.staff].sort((a, b) => n(b) - n(a) || p.staff.indexOf(a) - p.staff.indexOf(b)) }));
}
