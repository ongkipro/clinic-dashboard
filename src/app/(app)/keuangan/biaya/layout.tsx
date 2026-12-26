// The list of Biaya with the open expense beside it (ADAPTIVE.md section 13): the list is @daftar, an expense keeps its own address.
import { ListRecord } from "../../../../components/templates/list-record";

export default function BiayaLayout({ children, daftar }: { children: React.ReactNode; daftar: React.ReactNode }) {
  return <ListRecord label="Daftar biaya" list={daftar}>{children}</ListRecord>;
}
