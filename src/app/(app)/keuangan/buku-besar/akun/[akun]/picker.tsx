"use client";
// Another account with the same period and branch: 36 accounts, so it is searched, and choosing opens it.
import { useRouter } from "next/navigation";
import { FormCombobox } from "../../../../../../components/ui/form-select";

export function AccountPicker({ active, accounts }: { active: string; accounts: { key: string; label: string; href: string }[] }) {
  const router = useRouter();
  return (
    <div className="w-72 max-w-full print:hidden">
      <FormCombobox key={active} aria-label="Akun" defaultValue={active} searchPlaceholder="Cari akun buku besar…" onValueChange={(v) => {
        const to = accounts.find((a) => a.key === v);
        if (to && v !== active) router.push(to.href);
      }}>
        {accounts.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
      </FormCombobox>
    </div>
  );
}
