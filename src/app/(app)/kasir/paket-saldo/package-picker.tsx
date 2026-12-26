"use client";
// Isi Paket: choosing a package opens it at once; the choice is the address (?versi=).
import { useRouter } from "next/navigation";
import { useId, useTransition } from "react";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_HINT, FIELD_LABEL } from "../../../../components/ui/form-styles";

export function PackagePicker({ value, packages }: { value: string | undefined; packages: { id: string; name: string; sold: boolean }[] }) {
  const router = useRouter();
  const [loading, start] = useTransition();
  const id = useId();
  return (
    <div className="grid w-full max-w-md min-w-0 gap-2">
      <label htmlFor={id} className={FIELD_LABEL}>Paket</label>
      <FormSelect id={id} value={value} searchPlaceholder="Cari paket…"
        onChange={(e) => { const v = e.target.value; if (v && v !== value) start(() => router.push(`/kasir/paket-saldo/isi-paket?${new URLSearchParams({ versi: v })}`)); }}>
        {packages.map((x) => <option key={x.id} value={x.id}>{x.sold ? `${x.name} (sudah terjual)` : x.name}</option>)}
      </FormSelect>
      <p role="status" className={`${FIELD_HINT} empty:hidden`}>{loading ? "Membuka paket…" : ""}</p>
    </div>
  );
}
