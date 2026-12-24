// Daftar Pasien with the open patient beside it (ADAPTIVE.md section 13): the search is @daftar, the patient keeps the own address, gate and audit
// entry, and is only opened by a press. Pages under other names (baru, gabung, impor, keluarga) stand alone.
import { ListRecord } from "../../../components/templates/list-record";

export default function PasienLayout({ children, daftar }: { children: React.ReactNode; daftar: React.ReactNode }) {
  return <ListRecord label="Daftar pasien" list={daftar}>{children}</ListRecord>;
}
