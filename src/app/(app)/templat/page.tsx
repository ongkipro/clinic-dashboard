// /templat: sends the acting role to its document page (template roles → Templat Dokumen, letter readers → Surat).
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../auth/policy";
import { PageTitle } from "../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../components/ui/states";
import { homeFor } from "./data";
import { LETTER_READERS, TEMPLATE_WRITERS } from "./labels";

async function Body() {
  const { to, role } = await homeFor();
  if (to) redirect(to);
  return <PermissionState title="Dokumen" object="dokumen" roles={[...new Set([...TEMPLATE_WRITERS, ...LETTER_READERS])] as Role[]} role={role} />;
}

export default function TemplatIndex() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Dokumen" />
      <Suspense fallback={<LoadingList />}>
        <Body />
      </Suspense>
    </main>
  );
}
