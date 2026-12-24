// The list of Piutang with the open receivable beside it (ADAPTIVE.md section 13): the list is @daftar, a receivable keeps its own address.
import { ListRecord } from "../../../components/templates/list-record";

export default function PiutangLayout({ children, daftar }: { children: React.ReactNode; daftar: React.ReactNode }) {
  return <ListRecord label="Daftar piutang" list={daftar}>{children}</ListRecord>;
}
