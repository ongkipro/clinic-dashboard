// The treatments of a visit the doctor marked as care for an earlier one (P06, rulebook 23): no bill, and the cashier sees why. The mark is set and taken
// back in Ruang Tindakan.
import { FormSection } from "../../../components/templates/form-page";
import { StatusBadge } from "../../../components/ui/status-badge";

export function FreeLines({ names }: { names: string[] }) {
  if (names.length === 0) return null;
  return (
    <FormSection title="Tindakan tanpa tagihan" description="Dokter atau perawat menandainya sebagai perawatan lanjutan dari keluhan pasien. Jika keliru, minta mereka mencabut tandanya di Ruang Tindakan." stacked>
      <ul aria-label="Tindakan tanpa tagihan" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
        {names.map((n, i) => (
          <li key={i} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0">
            <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{n}</span>
            <StatusBadge tone="success">Tanpa tagihan</StatusBadge>
          </li>
        ))}
      </ul>
    </FormSection>
  );
}
