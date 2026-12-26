// An account that is signed in but has no usable role or branch, or has left its clinic: one text for all of them, so nothing is said about why
// or where. With whose account it is, whom to ask, and the way out. Shown at "/" (src/app/page.tsx) and at every address of the clinic app
// (src/app/(app)/layout.tsx).
import { getAuth } from "../../auth/instance";
import { PintuKhususScene } from "../../components/art/scenes";
import { AccountCue } from "./account-cue";
import { EntryFrame } from "./entry-frame";
import { SignOutLink } from "./sign-out-link";

export function NoRole() {
  return (
    <EntryFrame
      scene={<PintuKhususScene className="block h-auto w-full" />}
      title="Akun Anda belum terhubung ke klinik"
      lead="Saat ini akun Anda tidak punya peran di klinik mana pun. Kalau klinik Anda sudah ditutup, aksesnya memang sudah berakhir. Kalau belum, hubungi Owner atau Admin Pusat klinik Anda."
    >
      <AccountCue auth={getAuth} />
      <SignOutLink />
    </EntryFrame>
  );
}
