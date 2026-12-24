// Permintaan Calon Pasien without an open request: the list is @daftar/page.tsx; here, beside it from t4, the place of the request.
import type { Metadata } from "next";
import { ChooseRecord } from "../../../../components/templates/choose-record";

export const metadata: Metadata = { title: "Permintaan Calon Pasien — Clinic Dashboard" };

export default function Page() {
  return <ChooseRecord title="Pilih permintaan" text="Siapa yang dihubungi, data yang dihapus, dan jawabannya muncul di sini." />;
}
