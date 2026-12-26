// Treatments on a visit's bill that a package already holds: a package of the patient (a session is reserved for the visit) or one chosen with the BC
// and not sold yet (it is sold first). Billed apart, the patient would pay the same treatment twice. A hint for the cashier: the database decides what
// a session pays, and the patient may still choose to pay apart.
import type { PatientPackages } from "../../../modules/packages/packages";

export type PackageUse = { service: string; name: string; package: string } & (
  | { kind: "sell"; href: string }
  // need: what is still to pay before the next session opens; pay: where, null when another patient owns the package (MW-11: a package of another branch is paid under Bayar untuk cabang lain)
  // times: chosen for today more than once; a session pays one time, so setting one aside would pay nothing (0638)
  | { kind: "times"; times: number }
  | { kind: "reserve"; pkg: string; reserved: number; visit: { id: string; checked_in_at: string }; need: number; pay: string | null });
type Mine = Pick<PatientPackages, "patient" | "can_reserve" | "packages" | "shared_packages" | "visits">;

export function packageUses(visitId: string, branch: string, services: { item_id: string; name: string; quantity?: number }[], mine: Mine | null, chosen: { name: string; services: string[]; href: string }[]): PackageUse[] {
  const visit = mine?.visits.find((v) => v.id === visitId); // a session is reserved for a visit of today only
  const own = !mine || !visit ? [] : [...(mine.can_reserve ? mine.packages.filter((p) => p.state === "active") : []), ...mine.shared_packages.filter((p) => p.can_reserve)];
  // the line a session can pay first, when the service stands on more than one
  return [...new Map([...services].sort((a, b) => (b.quantity ?? 1) - (a.quantity ?? 1)).map((s) => [s.item_id, s])).values()].flatMap((s): PackageUse[] => {
    const has = own.filter((p) => p.next_need !== null && p.sessions.some((x) => x.state === "available" && x.service_item_id === s.item_id)).sort((a, b) => a.next_need! - b.next_need!)[0];
    if (has && (s.quantity ?? 1) > 1) return [{ kind: "times", service: s.item_id, name: s.name, package: has.name, times: s.quantity! }];
    if (has) return [{ kind: "reserve", service: s.item_id, name: s.name, package: has.name, pkg: has.id, reserved: has.reserved, visit: visit!, need: Math.max(0, has.next_need!), pay: !("invoice_id" in has) || !has.invoice_id ? null : has.sold_branch.id === branch ? `/kasir/${has.invoice_id}` : `/kasir/paket-saldo/${mine!.patient?.id}#cabang-lain` }];
    const sale = chosen.find((c) => c.services.includes(s.item_id));
    return sale ? [{ kind: "sell", service: s.item_id, name: s.name, package: sale.name, href: sale.href }] : [];
  });
}
