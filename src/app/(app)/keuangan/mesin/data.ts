// Mesin EDC & QRIS (MF-7): the machines of the reader's branches and, for finance and the owner, the providers that pay out for the whole clinic.
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { paymentMachines } from "../../../../modules/cashier/machines/machines";
import type { Machine } from "../../../../modules/cashier/machines/model";
import { PAYLATER_PROVIDERS } from "../../../../modules/cashier/kasir/tender";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";

const READERS = ["owner", "finance", "manager"];
export type MachinePage = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" }
  | { kind: "ok"; ctx: RenderedContext; machines: Machine[]; branches: { id: string; name: string }[]; /** providers without terms yet; null: a manager keeps none */ providers: { kind: "paylater" | "voucher"; name: string }[] | null };

export async function loadMachinePage(): Promise<MachinePage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const c = rc.active.context;
  if (!READERS.includes(c.actingRole)) return { kind: "forbidden", role: c.actingRole };
  if (c.actingRole === "manager" && !c.activeBranchId) return { kind: "no-branch" };
  return withTenantContext(await appPool(), c, async (db) => {
    const machines = await paymentMachines(db);
    const branches = (await db.query<{ id: string; name: string }>(`select id, name from branches order by name, id`)).rows.filter((b) => c.actingRole !== "manager" || b.id === c.activeBranchId);
    const known = new Set(machines.map((m) => `${m.kind}:${m.name.toUpperCase()}`));
    const platforms = c.actingRole === "manager" ? [] : (await db.query<{ name: string }>(`select name from voucher_platforms where active order by name`)).rows;
    const providers = c.actingRole === "manager" ? null : [...PAYLATER_PROVIDERS.map((name) => ({ kind: "paylater" as const, name })), ...platforms.map((p) => ({ kind: "voucher" as const, name: p.name }))]
      .filter((p) => !known.has(`${p.kind}:${p.name.toUpperCase()}`));
    return { kind: "ok" as const, ctx: renderedContext(c), machines, branches, providers };
  });
}
