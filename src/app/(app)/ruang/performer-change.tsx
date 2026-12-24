// Koreksi Pelaksana on a finished treatment (RULEBOOK 60, 0255): the person the record names, or the supervising doctor, says who really did it. Read apart
// from the record: when it cannot be read, or the reader may not correct, nothing is offered.
import "server-only";
import { cache } from "react";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import type { RenderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { type PerformerChoices, performerChoices } from "../../../modules/treatment/performer";
import { PerformerForm } from "./performer-form";
import { hasAuthenticator } from "./step-up";

const choices = cache(async (visit: string): Promise<PerformerChoices | null> => {
  const rc = await requestContext();
  if (rc.kind !== "ok") return null;
  return withTenantContext(await appPool(), rc.active.context, (db) => performerChoices(db, visit)).catch((e) => {
    if (!(e instanceof CommandError)) console.error("ruang: reader failed", { reader: "performer", error: e instanceof Error ? e.name : "unknown" });
    return null;
  });
});
export async function PerformerChange({ ctx, visit, execution, name }: { ctx: RenderedContext; visit: string; execution: string; name: string }) {
  const c = await choices(visit);
  const now = c?.treatments?.[execution];
  if (!c || !now) return null;
  const people = c.people.filter((p) => p.id !== now);
  const helped = c.assistants?.[execution] ?? null; // no list: a database before 0347
  const others = people.filter((p) => p.id !== helped);
  const factor = await hasAuthenticator();
  return (
    <div className="flex min-w-0 flex-wrap items-start gap-2 empty:hidden">
      {people.length > 0 && <PerformerForm ctx={ctx} execution={execution} name={name} people={people} factor={factor} />}
      {c.assistants && (others.length > 0 || helped) && <PerformerForm assistant={{ none: helped !== null }} ctx={ctx} execution={execution} name={name} people={others} factor={factor} />}
    </div>
  );
}
