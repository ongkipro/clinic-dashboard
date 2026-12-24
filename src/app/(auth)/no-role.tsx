// An account that is signed in but has no usable role or branch: the sign-in screens' frame, with whose account it is, whom to ask, and the way
// out. Shown at "/" (src/app/page.tsx) and at every address of the clinic app (src/app/(app)/layout.tsx).
import { getAuth } from "../../auth/instance";
import { SignOut } from "../../components/shell/shell";
import { buttonVariants } from "../../components/ui/button";
import { BlockedState } from "../../components/ui/states";
import { AccountCue } from "./account-cue";
import { AuthHeader } from "./auth-header";
import s from "./auth.module.css";

export function NoRole() {
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <AuthHeader title="Akun belum siap dipakai" />
        <AccountCue auth={getAuth} />
        <BlockedState reason="Akun Anda belum punya peran atau cabang aktif" unblock="Owner atau Admin Pusat klinik Anda dapat menambahkannya" />
        <SignOut className={buttonVariants({ variant: "outline" })} />
      </div>
    </main>
  );
}
