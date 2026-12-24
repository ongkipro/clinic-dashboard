// Tampilan (Saya › Tampilan, 19:229, DESIGN.md Materials; HYG-NAV-1): device-local appearance. Light only (D-15); increased contrast
// follows the device setting (prefers-contrast); "Kurangi transparansi" is the one switch, because Safari has no
// prefers-reduced-transparency. No tenant data.
import type { Metadata } from "next";
import { FormRow, FormSection } from "../../../../components/templates/form-page";
import { SayaFrame } from "../frame";
import { MediaState, ReduceTransparency } from "./toggle";

export const metadata: Metadata = { title: "Tampilan — Clinic Dashboard" };

export default function TampilanPage() {
  return (
    <SayaFrame on="/saya/tampilan">
      <FormSection title="Di perangkat ini" description="Disimpan di perangkat ini saja.">
        <ReduceTransparency />
      </FormSection>
      <FormSection title="Mengikuti pengaturan perangkat" description="Ubah di pengaturan perangkat Anda.">
        <FormRow label="Kontras tinggi" help="Teks dan garis lebih tegas."><MediaState query="(prefers-contrast: more)" /></FormRow>
        <FormRow label="Kurangi gerakan" help="Perpindahan tampilan tanpa gerakan."><MediaState query="(prefers-reduced-motion: reduce)" /></FormRow>
      </FormSection>
    </SayaFrame>
  );
}
