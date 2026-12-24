// The list of Permintaan Data Pasien (UX-30, PR-50; T-121), beside the open request from t4 (../layout.tsx).
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { PermissionState } from "../../../../../components/ui/states";
import { loadDsrList } from "../data";
import { parseFilter } from "../model";
import { LIST, RequestListView } from "../view";

type Q = { status?: string; hak?: string };

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const loaded = await loadDsrList();
  if (loaded.kind === "redirect") redirect(loaded.to);
  if (loaded.kind === "forbidden") return <><PageTitle title={LIST.label} /><PermissionState object="permintaan data pasien" roles={["owner", "admin_pusat"]} role={loaded.role} /></>;
  return <RequestListView rows={loaded.data.rows} filter={parseFilter(q)} now={loaded.data.now} role={loaded.ctx.r} />;
}

export default function DaftarPermintaanData({ searchParams }: { searchParams: Promise<Q> }) {
  return <Suspense fallback={<ListPage pane as="section" title={LIST.label} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>;
}
