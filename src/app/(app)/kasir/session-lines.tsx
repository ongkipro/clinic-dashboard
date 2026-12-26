// The treatments of a visit that a reserved package session pays (N01, PR-20, B-15): they are not on the bill, and the cashier sees why. To let the patient
// pay instead, the reservation is released on Paket & Saldo.
import Link from "next/link";
import { FormSection } from "../../../components/templates/form-page";
import { StatusBadge } from "../../../components/ui/status-badge";
import { link } from "./frame";

export function SessionLines({ names, manage, card }: { names: string[]; manage: string | null; /** Kartu Sisa Paket: such a visit has no paper of its own */ card?: string | null }) {
  if (names.length === 0) return null;
  return (
    <FormSection title="Sesi paket dipesan untuk kunjungan ini" description="Sudah dibayar lewat paket, jadi tidak masuk tagihan." stacked>
      <ul aria-label="Tindakan yang memakai sesi paket" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
        {names.map((n, i) => (
          <li key={i} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0">
            <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{n}</span>
            <StatusBadge tone="success">Memakai sesi paket</StatusBadge>
          </li>
        ))}
      </ul>
      {card && <Link href={card} prefetch={false} className={`${link} justify-self-start text-sm`}>Kartu Sisa Paket</Link>}
      {manage && <Link href={manage} className={`${link} justify-self-start text-sm`}>Buka Paket &amp; Saldo</Link>}
    </FormSection>
  );
}
