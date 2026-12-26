// The list of Keluhan with the open complaint beside it (ADAPTIVE.md section 13): the list is @daftar, the complaint keeps its own address.
// The other pages under it (baru, lapor) stand alone, and insiden has a list of its own.
import { ListRecord } from "../../../components/templates/list-record";

export default function KeluhanLayout({ children, daftar }: { children: React.ReactNode; daftar: React.ReactNode }) {
  return <ListRecord label="Daftar keluhan" list={daftar}>{children}</ListRecord>;
}
