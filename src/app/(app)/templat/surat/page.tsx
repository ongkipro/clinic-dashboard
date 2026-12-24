// Surat without an open letter (19:92): the list is @daftar/page.tsx. Beside it from t4, the place of the letter.
import type { Metadata } from "next";
import { ChooseRecord } from "../../../../components/templates/choose-record";

export const metadata: Metadata = { title: "Surat — Clinic Dashboard" };

export default function SuratPage() {
  return <ChooseRecord title="Pilih surat" text="Isi surat, tanda tangan, dan riwayat versinya muncul di sini." />;
}
