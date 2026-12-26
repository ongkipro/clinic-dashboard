// The list of Lead with the open lead beside it (ADAPTIVE.md section 13): the list is @daftar, the lead keeps its own address.
import { ListRecord } from "../../../components/templates/list-record";

export default function LeadLayout({ children, daftar }: { children: React.ReactNode; daftar: React.ReactNode }) {
  return <ListRecord label="Daftar lead" list={daftar}>{children}</ListRecord>;
}
