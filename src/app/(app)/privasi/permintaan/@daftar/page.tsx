// The list of Permintaan Data (UX-30, PR-50; T-121; ACCESS-12, -13), beside the open request from t4 (../layout.tsx).
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage } from "../../../../../components/templates/templates";
import { PermissionState } from "../../../../../components/ui/states";
import { loadDsrList } from "../data";
import { parseFilter } from "../model";
import { LIST, RequestListView } from "../view";

type Q = { status?: string; hak?: string; dari?: string };

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const loaded = await loadDsrList();
  if (loaded.kind === "redirect") redirect(loaded.to);
  if (loaded.kind === "forbidden") return <PermissionState title={LIST.label} object="permintaan data" roles={["owner", "admin_pusat"]} duty="Pelindungan data" role={loaded.role} />;
  return <RequestListView rows={loaded.data.rows} contacts={loaded.contacts} filter={parseFilter(q)} now={loaded.data.now} role={loaded.ctx.r} />;
}

export default function DaftarPermintaanData({ searchParams }: { searchParams: Promise<Q> }) {
  return <Suspense fallback={<ListPage pane as="section" title={LIST.label} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>;
}
