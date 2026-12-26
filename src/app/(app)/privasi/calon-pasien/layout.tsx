// The list of Permintaan Data with the open request of a person who is not a patient beside it (ADAPTIVE.md section 13): the list is @daftar, the request keeps its own address.
import { ListRecord } from "../../../../components/templates/list-record";

export default function CalonPasienLayout({ children, daftar }: { children: React.ReactNode; daftar: React.ReactNode }) {
  return <ListRecord label="Daftar permintaan data" list={daftar}>{children}</ListRecord>;
}
