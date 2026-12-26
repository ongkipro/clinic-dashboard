// "Bisa dibayar dengan paket" on the visit's bill (package-use.ts): sell the chosen package first, or reserve a session of the patient's package here.
import Link from "next/link";
import { FormSection } from "../../../components/templates/form-page";
import { ItemCell } from "../../../components/templates/person";
import { buttonVariants } from "../../../components/ui/button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { rp } from "./labels";
import type { PackageUse } from "./package-use";
import { ReserveForm } from "./paket-saldo/forms";

export function PackageUses({ ctx, uses, tz }: { tz: string; ctx: RenderedContext; uses: PackageUse[] }) {
  if (uses.length === 0) return null;
  return (
    <FormSection title="Bisa dibayar dengan paket" description="Pakai paketnya dulu, supaya pasien tidak membayar tindakan yang sama dua kali." stacked>
      <ul aria-label="Bisa dibayar dengan paket" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
        {uses.map((u) => (
          <li key={u.service} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
            <ItemCell name={u.name} code={u.kind === "times" ? `Dipilih ${u.times} kali untuk hari ini, padahal satu sesi ${u.package} hanya untuk 1 kali. Bila memakai paket: tandai Tidak Jadi di Tindakan yang dipilih, lalu minta dokter menambah tindakan ini 1 kali` : u.kind === "sell" ? `Termasuk ${u.package}, yang dipilih pasien dan belum dijual` : u.need > 0 ? `Ada di ${u.package}. Perlu bayar ${rp(u.need)} lagi untuk membuka sesinya` : `Ada di ${u.package} milik pasien`} />
            {u.kind === "sell" ? <Link href={u.href} aria-label={`Jual Paket ${u.package}`} className={`${buttonVariants()} no-underline`}>Jual Paket</Link>
              : u.kind === "times" ? null : u.need === 0 ? <ReserveForm tz={tz} ctx={ctx} pkg={u.pkg} reserved={u.reserved} visits={[u.visit]} services={[{ id: u.service, name: u.name }]} blocked={null} prominent />
              : u.pay && <Link href={u.pay} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Bayar Cicilan</Link>}
          </li>
        ))}
      </ul>
    </FormSection>
  );
}
