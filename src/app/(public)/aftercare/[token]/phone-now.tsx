// What to do at a sign of danger (VF-4): server-safe so showing it on a sent online check does not load online-check.tsx or its photo encoder.
import { Phone, TriangleAlert } from "lucide-react";

/** What to do at a sign of danger; the number is the clinic's own. */
export function PhoneNow({ phone, sent }: { phone: string | null; sent?: boolean }) {
  return (
    <div role="alert" className="grid gap-3 rounded-[var(--radius-field)] bg-[var(--danger-soft)] p-3 text-[var(--danger)]">
      <p className="m-0 flex items-start gap-2 font-semibold"><TriangleAlert aria-hidden className="mt-1 size-4 shrink-0" />{sent ? "Terkirim. Telepon klinik sekarang, jangan menunggu balasan." : "Ini tanda bahaya. Telepon klinik sekarang, jangan menunggu balasan."}</p>
      {phone && <a href={`tel:${phone.replace(/[^+\d]/g, "")}`} className="inline-flex min-h-[var(--target)] items-center justify-center gap-2 rounded-[var(--radius-field)] bg-[var(--danger)] px-4 font-semibold text-white no-underline"><Phone aria-hidden className="size-4" />Telepon Klinik</a>}
      <p className="m-0 text-[0.94rem]">Klinik tidak mengangkat, atau sesak dan penglihatan terganggu? Pergi ke IGD terdekat.</p>
    </div>
  );
}
