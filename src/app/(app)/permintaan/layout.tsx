// The list of Permintaan Klinis with the open request beside it (ADAPTIVE.md section 13): the list is @daftar, the request keeps its own address.
// The list keeps itself current also while a request is open beside it, so the refresh stands here and not on the page without one.
import { ListRecord } from "../../../components/templates/list-record";
import { WorklistRefresh } from "../../../components/ui/worklist-refresh";

export default function PermintaanLayout({ children, daftar }: { children: React.ReactNode; daftar: React.ReactNode }) {
  return (
    <>
      <ListRecord label="Daftar permintaan klinis" list={daftar}>{children}</ListRecord>
      <WorklistRefresh />
    </>
  );
}
