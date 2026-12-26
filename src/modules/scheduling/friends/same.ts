// Datang Bersama (FF-9): the starts at which two to four people can be served at the same time. Pure. Every one needs an own person, and an own room or
// device wherever a service needs one of that kind; `prefer` is who the patient has now.
export type Free = { startsAt: Date; endsAt: Date; staff: string[]; rooms: Record<string, string[]>; devices: Record<string, string[]> };
export type Same = { startsAt: Date; staff: string[] }; // one person per patient, in the order asked

// One different entry for each list, the first ones preferred; null when there are not enough.
export function different(lists: readonly (readonly string[])[], used: ReadonlySet<string> = new Set()): string[] | null {
  if (lists.length === 0) return [];
  for (const x of lists[0]) {
    if (used.has(x)) continue;
    const rest = different(lists.slice(1), new Set([...used, x]));
    if (rest) return [x, ...rest];
  }
  return null;
}
const enough = (all: readonly Record<string, string[]>[]) =>
  [...new Set(all.flatMap((x) => Object.keys(x)))].every((kind) => different(all.filter((x) => kind in x).map((x) => x[kind])) !== null);

export function sameTime(free: readonly (readonly Free[])[], prefer: readonly (string | null)[] = []): Same[] {
  const [first, ...others] = free;
  return (first ?? []).flatMap((a) => {
    const all = [a, ...others.map((l) => l.find((x) => x.startsAt.getTime() === a.startsAt.getTime()))];
    if (!all.every((x): x is Free => !!x)) return [];
    const staff = different(all.map((x, i) => { const p = prefer[i]; return p && x.staff.includes(p) ? [p, ...x.staff.filter((s) => s !== p)] : x.staff; }));
    return staff && enough(all.map((x) => x.rooms)) && enough(all.map((x) => x.devices)) ? [{ startsAt: a.startsAt, staff }] : [];
  });
}
