// Permintaan Saya without an open request: the list is @daftar/page.tsx; here, beside it from t4, the place of the request.
import type { Metadata } from "next";
import { ChooseRecord } from "../../../../components/templates/choose-record";

export const metadata: Metadata = { title: "Permintaan Saya — Clinic Dashboard" };

export default function PermintaanSayaPage() {
  return <ChooseRecord title="Pilih permintaan" text="Yang diminta, keputusannya, dan alasannya muncul di sini." />;
}
