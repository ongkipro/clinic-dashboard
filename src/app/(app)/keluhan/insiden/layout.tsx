// The register of incidents with the open one beside it (ADAPTIVE.md section 13): the list is @daftar, the incident keeps its own address.
// Baru and Cetak stand alone.
import { ListRecord } from "../../../../components/templates/list-record";

export default function InsidenLayout({ children, daftar }: { children: React.ReactNode; daftar: React.ReactNode }) {
  return <ListRecord label="Daftar insiden" list={daftar}>{children}</ListRecord>;
}
