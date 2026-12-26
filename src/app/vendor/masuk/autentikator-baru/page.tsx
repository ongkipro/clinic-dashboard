import type { Metadata } from "next";
import Link from "next/link";
import { EntryFrame } from "../../../(auth)/entry-frame";
import { Renew } from "../../../(auth)/renew";
import { hasAuthenticator, needsSession } from "../../../(auth)/step-guard";
import { PintuKhususScene } from "../../_lib/scene";
import { vendorAuth } from "../../_lib/server";

export const metadata: Metadata = { title: "Pasang Autentikator Baru" };

export default async function VendorAutentikatorBaruPage() {
  await needsSession(vendorAuth, "/vendor/masuk");
  // The old one was turned off already and the new one never came: only the password is needed now.
  const cut = !(await hasAuthenticator(vendorAuth, true));
  return (
    <EntryFrame surface="vendor" scene={<PintuKhususScene className="block h-auto w-full" />} footer={<p><Link href="/vendor/masuk/bantuan" prefetch={false}>Kode cadangan habis?</Link></p>}>
      <Renew cut={cut} base="/vendor/api/auth" home="/vendor" />
    </EntryFrame>
  );
}
