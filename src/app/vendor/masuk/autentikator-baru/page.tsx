import type { Metadata } from "next";
import { EntryFrame } from "../../../(auth)/entry-frame";
import { Renew } from "../../../(auth)/renew";
import { needsSession } from "../../../(auth)/step-guard";
import { PintuKhususScene } from "../../_lib/scene";
import { vendorAuth } from "../../_lib/server";

export const metadata: Metadata = { title: "Pasang Autentikator Baru" };

export default async function VendorAutentikatorBaruPage() {
  await needsSession(vendorAuth, "/vendor/masuk");
  return (
    <EntryFrame surface="vendor" scene={<PintuKhususScene className="block h-auto w-full" />} footer={<p><a href="/vendor/masuk/bantuan">Kode cadangan habis?</a></p>}>
      <Renew base="/vendor/api/auth" home="/vendor" />
    </EntryFrame>
  );
}
