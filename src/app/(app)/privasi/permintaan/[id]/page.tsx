// UX-30 ▸ Permintaan detail page (PR-50; T-121).
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { EmptyState, LoadingList, PermissionState } from "../../../../../components/ui/states";
import { loadDsrDetail } from "../data";
import { LIST, RequestDetailView } from "../view";

export const metadata: Metadata = { title: "Detail Permintaan Data" };
const TITLE = "Detail Permintaan Data";

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const loaded = await loadDsrDetail(id);
  if (loaded.kind === "redirect") redirect(loaded.to);
  if (loaded.kind === "forbidden") return <><PageTitle title={TITLE} /><PermissionState object="permintaan data pasien" roles={["owner", "admin_pusat"]} role={loaded.role} /></>;
  if (loaded.kind === "not_found") return <><PageTitle title={TITLE} back={LIST} /><EmptyState message="Permintaan data tidak ditemukan." /></>;
  return <RequestDetailView detail={loaded.detail} options={loaded.linkOptions} copy={loaded.copy} ctx={loaded.ctx} facts={loaded.facts} />;
}

// The <main> is the frame's (../layout.tsx): from t4 the list stands beside this page.
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<><PageTitle title={TITLE} back={LIST} /><LoadingList label="Memuat detail permintaan data" /></>}>
      <Body params={params} />
    </Suspense>
  );
}
