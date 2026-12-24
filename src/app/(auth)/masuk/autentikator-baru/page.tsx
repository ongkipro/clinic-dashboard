import type { Metadata } from "next";
import { getAuth } from "../../../../auth/instance";
import { PintuKhususScene } from "../../../../components/art/scenes";
import { EntryFrame } from "../../entry-frame";
import { Renew } from "../../renew";
import { needsSession } from "../../step-guard";
import { afterSignIn } from "../after";

export const metadata: Metadata = { title: "Pasang Autentikator Baru" };

export default async function AutentikatorBaruPage() {
  await needsSession(getAuth, "/masuk");
  return (
    <EntryFrame scene={<PintuKhususScene className="block h-auto w-full" />} footer={<p><a href="/masuk/bantuan">Kode cadangan habis?</a></p>}>
      <Renew next={afterSignIn} home="/masuk/dipulihkan" />
    </EntryFrame>
  );
}
