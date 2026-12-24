// The list of Permintaan Calon Pasien with the open request beside it (ADAPTIVE.md section 13): the list is @daftar, the request keeps its own address.
import { ListRecord } from "../../../../components/templates/list-record";

export default function CalonPasienLayout({ children, daftar }: { children: React.ReactNode; daftar: React.ReactNode }) {
  return <ListRecord label="Daftar permintaan calon pasien" list={daftar}>{children}</ListRecord>;
}
