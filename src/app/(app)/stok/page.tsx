// Stok (UX-11): /stok lands on the acting role's first useful segment (plan P3-1).
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../auth/policy";
import { LoadingList, PermissionState } from "../../../components/ui/states";
import { homeRole } from "./data";
import { HOME } from "./labels";

async function Body() {
  const r = await homeRole();
  if (r.kind === "redirect") redirect(r.to);
  const to = r.role ? HOME[r.role] : undefined;
  if (to) redirect(to);
  return <PermissionState title="Stok" object="stok" roles={Object.keys(HOME) as Role[]} role={r.role ?? undefined} />;
}

export default function StokPage() {
  return (
    <main className="grid w-full min-w-0 gap-4">
      <Suspense fallback={<LoadingList />}>
        <Body />
      </Suspense>
    </main>
  );
}
