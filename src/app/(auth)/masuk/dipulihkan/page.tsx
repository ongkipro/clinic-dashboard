// After every clinic sign-in step (Masuk, Verifikasi, Aktifkan 2FA): when the account was just recovered through an Owner's recovery
// link (IAM-15), the holder sees a one-time notice before the app; otherwise this page sends straight on to "/". G-30 (HYG-AUDIT-69): a
// person who left an invitation to sign in (invite-return.ts, a flag only) goes back to /undangan, which finds its token in the tab.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { withTenantContext } from "../../../../db/rls/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { PintuKhususScene } from "../../../../components/art/scenes";
import { ClinicFrame } from "../../clinic-frame";
import { acknowledgeRecoveryAction } from "./actions";
import { returnsToInvitation } from "./invite-return";
import { recoveryNotice } from "./notice";
import s from "../../auth.module.css";

export const metadata: Metadata = { title: "Akses Dipulihkan", robots: { index: false, follow: false } };

const when = new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Jakarta" });

async function Notice() {
  await connection();
  // As before HYG-AUDIT-69 (the old ?undangan=<token> return-to went straight to the invitation): the invitation page handles every
  // session state. Checked before the IAM-15 notice on purpose: a recovered holder who also came from an invitation sees the notice
  // at the next sign-in instead (it stays until acknowledged).
  if (await returnsToInvitation()) redirect("/undangan");
  const rc = await requestContext({ activity: false });
  // Anything but a ready session goes on to "/", which gates as before (enrolment, lock, sign-in): no flow changes for anyone else.
  if (rc.kind !== "ok") redirect("/");
  const n = await withTenantContext(await appPool(), rc.active.context, (db) => recoveryNotice(db));
  if (!n) redirect("/");
  return (
    <form className={s.group} action={acknowledgeRecoveryAction}>
      <p className={s.lead} role="status">
        Akses akun Anda dipulihkan pada {when.format(n.at)} WIB oleh {n.by === "platform" ? "KlinikMu" : "Owner"}. Bukan Anda yang meminta? Segera hubungi {n.by === "platform" ? "KlinikMu" : "Owner"}.
      </p>
      <button className={s.primary} type="submit">
        Saya Mengerti
      </button>
    </form>
  );
}

export default function DipulihkanPage() {
  return (
    <ClinicFrame scene={<PintuKhususScene className="block h-auto w-full" />} title="Akses dipulihkan">
      <Suspense fallback={<p className={s.lead} aria-busy="true" />}>
        <Notice />
      </Suspense>
    </ClinicFrame>
  );
}
