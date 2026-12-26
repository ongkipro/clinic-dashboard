// The letters with the open one beside them (ADAPTIVE.md section 13): the list is @daftar, the letter keeps its own address.
import { ListRecord } from "../../../../components/templates/list-record";

export default function SuratLayout({ children, daftar }: { children: React.ReactNode; daftar: React.ReactNode }) {
  return <ListRecord label="Daftar surat" list={daftar}>{children}</ListRecord>;
}
