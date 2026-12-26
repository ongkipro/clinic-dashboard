// A section or a branch that does not exist, or a branch outside the reader's own (the pages call notFound()).
import { MissingPage } from "../katalog/page-parts";

export default function NotFound() {
  return <MissingPage title="Halaman tidak ditemukan" back={{ label: "Pengaturan", href: "/pengaturan" }} />;
}
