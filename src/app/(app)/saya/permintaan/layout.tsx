// The list of Permintaan Saya with the open request beside it (ADAPTIVE.md section 13): the list is @daftar, the request keeps its own address.
import { ListRecord } from "../../../../components/templates/list-record";

export default function PermintaanSayaLayout({ children, daftar }: { children: React.ReactNode; daftar: React.ReactNode }) {
  return <ListRecord label="Daftar permintaan saya" list={daftar}>{children}</ListRecord>;
}
