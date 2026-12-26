// What is in a cream the clinic made itself, before it is used in the room (GF-10): the pack names no ingredients, so an allergy is checked here. By name only, as on the prescription.
import { OctagonAlert } from "lucide-react";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { madeNames } from "../../../modules/inventory/making";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { allergiesInName } from "../pemeriksaan/labels";

/** `allergies`: null when they could not be read; the page says that itself. */
export async function MadeNotice({ items, allergies }: { items: string[]; allergies: string[] | null }) {
  const rc = items.length === 0 ? null : await requestContext();
  if (rc?.kind !== "ok") return null;
  let made: Awaited<ReturnType<typeof madeNames>>;
  try {
    made = await withTenantContext(await appPool(), rc.active.context, (db) => madeNames(db, [...new Set(items)]));
  } catch (e) {
    if (e instanceof CommandError) return null;
    throw e;
  }
  if (made.length === 0) return null;
  return (
    <section aria-label="Isi racikan klinik" className="grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4">
      <h2 className="m-0 text-base font-semibold">Isi racikan klinik</h2>
      {made.map((m) => {
        const hit = [...new Set(m.ingredients.flatMap((i) => allergiesInName(allergies ?? [], i)))];
        return (
          <div key={m.item_id} className="grid min-w-0 gap-1">
            <p className="m-0 text-sm [overflow-wrap:anywhere]"><span className="font-medium">{m.name}</span>{`: ${m.ingredients.join(", ")}`}</p>
            {hit.length > 0 && <p role="alert" className="m-0 flex items-start gap-2 text-sm font-semibold text-destructive [overflow-wrap:anywhere]"><OctagonAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{`Pasien alergi ${hit.join(", ")}. Jangan dipakai sebelum bertanya ke dokter.`}</p>}
          </div>
        );
      })}
    </section>
  );
}
