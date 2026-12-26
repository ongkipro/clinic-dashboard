// Pembelian (UX-52): /pembelian lands on the acting role's segment (finance: Utang; others: PO).
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../auth/policy";
import { LoadingList, PermissionState } from "../../../components/ui/states";
import { homeRole } from "./data";
import { Main } from "./frame";
import { HOME, READERS } from "./labels";

async function Body() {
  const r = await homeRole();
  if (r.kind === "redirect") redirect(r.to);
  if (r.role && READERS.has(r.role)) redirect(HOME(r.role));
  return <PermissionState title="Pembelian" object="pembelian" roles={[...READERS] as Role[]} role={r.role ?? undefined} />;
}

export default function PembelianPage() {
  return <Main><Suspense fallback={<LoadingList />}><Body /></Suspense></Main>;
}
