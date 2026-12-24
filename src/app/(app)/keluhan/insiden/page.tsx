// Insiden Keselamatan Pasien without an open incident (UX-28 ▸ Insiden): the list is @daftar/page.tsx. Beside it from t4, the place of the incident.
import type { Metadata } from "next";
import { ChooseRecord } from "../../../../components/templates/choose-record";

export const metadata: Metadata = { title: "Insiden Keselamatan Pasien — Clinic Dashboard" };

export default function InsidenPage() {
  return <ChooseRecord title="Pilih insiden" text="Laporan, investigasi, dan keputusan pelaporannya muncul di sini." />;
}
