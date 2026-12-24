// The list of Data Staf with the open staff member beside it (ADAPTIVE.md section 13): the list is @daftar, the staff member keeps their own
// address. Target, Kompetensi and the credential forms under this address stand alone.
import { ListRecord } from "../../../components/templates/list-record";

export default function StafLayout({ children, daftar }: { children: React.ReactNode; daftar: React.ReactNode }) {
  return <ListRecord label="Daftar staf" list={daftar}>{children}</ListRecord>;
}
