// The supplier invoices with the open one beside them (ADAPTIVE.md section 13): the list is @daftar, the invoice keeps its own address.
import { ListRecord } from "../../../../components/templates/list-record";

export default function UtangLayout({ children, daftar }: { children: React.ReactNode; daftar: React.ReactNode }) {
  return <ListRecord label="Daftar faktur pemasok" list={daftar}>{children}</ListRecord>;
}
