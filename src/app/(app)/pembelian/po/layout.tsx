// The list of Purchase Order with the open one beside it (ADAPTIVE.md section 13): the list is @daftar, the PO keeps its own address.
import { ListRecord } from "../../../../components/templates/list-record";

export default function PoLayout({ children, daftar }: { children: React.ReactNode; daftar: React.ReactNode }) {
  return <ListRecord label="Daftar PO" list={daftar}>{children}</ListRecord>;
}
