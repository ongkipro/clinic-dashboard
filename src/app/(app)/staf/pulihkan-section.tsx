// Pemulihan Akses section of the staff detail (IAM-15), rendered for the Owner only: the open recovery link (deadline, Batalkan), or the
// Pulihkan Akses sheet. Reads the grant under RLS (owner-only policy) in the request's active context.
import { openRecovery } from "../../../auth/recovery";
import { withTenantContext } from "../../../db/rls/context";
import type { RenderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { CancelRecovery, IssueRecovery } from "./pulihkan-forms";

const time = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });

export async function RecoverySection({ staffId, name, ctx }: { staffId: string; name: string; ctx: RenderedContext }) {
  const rc = await requestContext({ activity: false });
  if (rc.kind !== "ok" || rc.active.context.actingRole !== "owner") return null;
  const open = await withTenantContext(await appPool(), rc.active.context, (db) => openRecovery(db, staffId));
  return (
    <div className="grid gap-3">
      <p className="m-0 text-sm text-[var(--label-2)]">
        Untuk staf yang lupa kata sandi atau kehilangan aplikasi autentikator. Pemulihan dicatat di Log Audit dan diberitahukan ke staf
        dan Owner.
      </p>
      {open
        ? <CancelRecovery key={open.id} grantId={open.id} staffId={staffId} until={`${time.format(open.expiresAt)} WIB`} ctx={ctx} />
        : <IssueRecovery staffId={staffId} name={name} ctx={ctx} />}
    </div>
  );
}
