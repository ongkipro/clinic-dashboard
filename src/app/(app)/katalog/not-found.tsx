// An item that does not exist, or belongs to another clinic (katalog/[id], its edit page and harga-cabang/[item] call notFound()).
import { MissingPage } from "./page-parts";

export default function NotFound() {
  return <MissingPage title="Item katalog tidak ditemukan" back={{ label: "Katalog & Harga", href: "/katalog" }} />;
}
