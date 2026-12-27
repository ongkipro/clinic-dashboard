import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuth } from "../../../../auth/instance";
import { PintuKhususScene } from "../../../../components/art/scenes";
import { ClinicFrame } from "../../clinic-frame";
import { Renew } from "../../renew";
import { hasAuthenticator, needsNoAuthenticator, needsSession } from "../../step-guard";
import { afterSignIn } from "../after";

export const metadata: Metadata = { title: "Pasang Autentikator Baru" };

export default async function AutentikatorBaruPage() {
  await needsSession(getAuth, "/masuk", "/terkunci");
  if (await needsNoAuthenticator(getAuth)) redirect("/");
  // The old one was turned off already and the new one never came: only the password is needed now.
  const cut = !(await hasAuthenticator(getAuth, true));
  return (
    <ClinicFrame scene={<PintuKhususScene className="block h-auto w-full" />} footer={<p><Link href="/masuk/bantuan" prefetch={false}>Kode cadangan habis?</Link></p>}>
      <Renew cut={cut} next={afterSignIn} home="/masuk/dipulihkan" />
    </ClinicFrame>
  );
}
