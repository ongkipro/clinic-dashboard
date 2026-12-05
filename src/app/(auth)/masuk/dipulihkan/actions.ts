"use server";
// "Saya mengerti" on the holder notice: acknowledges the caller's own account_recovery_used notification (notification_ack checks
// that it is visible to the caller), then continues to the app.
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { ack } from "../../../../modules/notifications/notifications";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { recoveryNotice } from "./notice";

export async function acknowledgeRecoveryAction(): Promise<void> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "ok") {
    await withTenantContext(await appPool(), rc.active.context, async (db) => {
      const n = await recoveryNotice(db);
      if (n) await ack(db, n.id);
    });
  }
  redirect("/");
}
