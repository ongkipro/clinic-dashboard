// The doctor's one tap (rulebook 2, 0262): the booked treatment is not done, and why. Shown only when the visit has a booking DP to decide about; never an amount.
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { stopOfVisit } from "../../../modules/cashier/deposits/outcomes";
import type { RenderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { DoctorStop, DoctorWithdraw } from "./deposit-stop-form";
import { STOP_LABEL } from "./deposit-stop-labels";

export async function DepositStop({ ctx, visit, closed }: { ctx: RenderedContext; visit: string; closed: boolean }) {
  const rc = await requestContext();
  if (rc.kind !== "ok") return null;
  const s = await withTenantContext(await appPool(), rc.active.context, (db) => stopOfVisit(db, visit)).catch((e: unknown) => {
    if (!(e instanceof CommandError)) console.error("pemeriksaan: reader failed", { reader: "deposit_stop", error: e instanceof Error ? e.name : "unknown" });
    return null;
  });
  if (!s || (!s.open && !s.cause) || (closed && s.open && !s.cause)) return null;
  return (
    <div role="group" aria-label="DP booking" className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border bg-muted/40 p-3 text-sm">
      <p className="m-0 min-w-0 flex-1 basis-64 [overflow-wrap:anywhere]">
        {!s.open ? `Layanan yang dipesan tidak dilakukan: ${STOP_LABEL[s.cause!].toLowerCase()}. DP pasien tidak hangus.`
          : s.cause ? `Kasir mencatat layanan yang dipesan tidak dilakukan: ${STOP_LABEL[s.cause].toLowerCase()}. Pastikan alasannya.`
          : "Pasien sudah membayar DP untuk layanan yang dipesan. Bila layanan itu tidak jadi dilakukan, catat alasannya agar DP tidak hangus."}
      </p>
      {s.open && <DoctorStop ctx={ctx} visit={visit} cause={s.cause === "clinic" ? null : s.cause} />}
      {s.open && s.cause && <DoctorWithdraw ctx={ctx} visit={visit} />}
    </div>
  );
}
