// A service or package that does not exist, or belongs to another clinic (the detail and edit pages call notFound()).
import { MissingPage } from "../katalog/page-parts";

export default function NotFound() {
  return <MissingPage title="Layanan tidak ditemukan" back={{ label: "Master Layanan", href: "/layanan" }} />;
}
