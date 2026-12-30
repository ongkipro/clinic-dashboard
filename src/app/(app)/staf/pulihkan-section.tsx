// Pemulihan Akses section of the staff detail (IAM-15), rendered for the Owner only: the open recovery link (deadline, Batalkan), or the
// Pulihkan Akses sheet. Reads the grant under RLS (owner-only policy) in the request's active context.
import { emailChanges, emailChangeText, helpState, openRecovery } from "../../../auth/recovery";
import { withTenantContext } from "../../../db/rls/context";
import type { RenderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { AskHelp, CancelRecovery, IssueRecovery } from "./pulihkan-forms";

const time = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });

const HELP = {
  wanted: "Permintaan sudah dikirim. Tim KlinikMu akan menghubungi orangnya.",
  checked: "Identitasnya sudah diperiksa. Menunggu persetujuan orang kedua di KlinikMu.",
  open: "Disetujui. Tautannya sudah diberikan langsung kepada orangnya.",
} as const;

export async function RecoverySection({ staffId, name, ctx }: { staffId: string; name: string; ctx: RenderedContext }) {
  const rc = await requestContext();
  if (rc.kind !== "ok" || rc.active.context.actingRole !== "owner") return null;
  const { open, help, changes } = await withTenantContext(await appPool(), rc.active.context, async (db) => ({
    open: await openRecovery(db, staffId),
    help: await helpState(db, staffId),
    changes: await emailChanges(db, staffId),
  }));
  const history = changes.length > 0 && (
    <ul className="m-0 grid list-none gap-1 p-0 text-sm text-muted-foreground">
      {changes.map((c, i) => (
        <li key={`${c.at.toISOString()}-${i}`} className="[overflow-wrap:anywhere]">
          {emailChangeText(c, `${time.format(c.at)} WIB`)}
        </li>
      ))}
    </ul>
  );
  if (help?.byPlatform) {
    return (
      <div className="grid gap-3">
        <p className="m-0 text-sm text-muted-foreground">
          Akun ini dipulihkan oleh KlinikMu, karena pemiliknya juga Owner atau memakainya di tempat lain. Dua orang dari KlinikMu memeriksa identitasnya lebih dulu.
        </p>
        {help.state && help.expiresAt
          ? <p className="m-0 text-sm" role="status">{HELP[help.state]} Berlaku sampai {time.format(help.expiresAt)} WIB.</p>
          : <AskHelp staffId={staffId} name={name} ctx={ctx} />}
        {history}
      </div>
    );
  }
  return (
    <div className="grid gap-3">
      <p className="m-0 text-sm text-muted-foreground">
        Untuk staf yang lupa kata sandi, kehilangan aplikasi autentikator, atau perlu email masuk baru. Pemulihan dicatat di Log Audit dan
        diberitahukan ke staf dan Owner.
      </p>
      {open
        ? <CancelRecovery key={open.id} grantId={open.id} staffId={staffId} until={`${time.format(open.expiresAt)} WIB`} newEmail={open.newEmail} ctx={ctx} />
        : <IssueRecovery staffId={staffId} name={name} ctx={ctx} />}
      {history}
    </div>
  );
}
