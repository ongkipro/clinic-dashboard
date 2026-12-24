// Permintaan Data Pasien without an open request (UX-30): the list is @daftar/page.tsx; here, beside it from t4, the place of the request.
import type { Metadata } from "next";
import { ChooseRecord } from "../../../../components/templates/choose-record";

export const metadata: Metadata = { title: "Permintaan Data Pasien — Clinic Dashboard" };

export default function Page() {
  return <ChooseRecord title="Pilih permintaan" text="Batas waktu, langkah berikutnya, dan buktinya muncul di sini." />;
}
