// The emergency kit of the branch, on the checklist before an injection or laser starts (CLINICAL-30, 0227): shown only when something is wrong with it, with
// the decision of the facility head for today. It warns and never blocks; a branch without a first check is told so once it offers injections, threads or laser (0344).
import "server-only";
import Link from "next/link";
import { Notice } from "../../../components/ui/notice";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { kitNotice } from "../../../modules/safety/registers";
import { KIT_PROBLEM } from "../logbook/labels";
import { logFailure } from "../../../lib/log";

export async function KitNotice() {
  const rc = await requestContext();
  if (rc.kind !== "ok") return null;
  const k = await withTenantContext(await appPool(), rc.active.context, (db) => kitNotice(db)).catch((e) => {
    // A second reader never closes the checklist.
    if (!(e instanceof CommandError)) logFailure("ruang: reader failed", e, { reader: "kit" });
    return null;
  });
  if (!k || k.problems.length === 0) return null;
  return (
    <Notice tone="safety" role="region" aria-label="Kit darurat">
      <div className="grid min-w-0 gap-1 font-normal text-foreground">
        <h2 className="m-0 text-sm font-semibold">Kit darurat perlu diperiksa</h2>
        <p className="m-0">{`${k.problems.map((x) => KIT_PROBLEM[x]).join(". ")}.`}</p>
        <p className="m-0">{k.decision ? `Keputusan ${k.decision.name} hari ini: tindakan suntik dan laser ${k.decision.continue ? "tetap berjalan" : "ditunda"}. ${k.decision.note}` : "Tanyakan Penanggung Jawab Klinik sebelum memulai suntikan atau laser."}</p>
        <Link href="/logbook?tab=emergency_kit" className="inline-flex min-h-[var(--target)] items-center justify-self-start font-medium underline underline-offset-2">Buka Kit Darurat</Link>
      </div>
    </Notice>
  );
}
