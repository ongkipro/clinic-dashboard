// Daftar Pasien without an open patient: the search is @daftar/page.tsx. Beside its results, from t4, the place of the patient's data.
import type { Metadata } from "next";
import { ChooseRecord } from "../../../components/templates/choose-record";

export const metadata: Metadata = { title: "Daftar Pasien — Clinic Dashboard" };

export default function PasienPage() {
  return <ChooseRecord title="Pilih pasien" text="Tekan nama pasien di daftar. Datanya muncul di sini." />;
}
