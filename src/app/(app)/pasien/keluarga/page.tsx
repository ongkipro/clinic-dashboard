// Keluarga / Wali is the filter "Punya wali" of Daftar Pasien; this address, which people saved, opens it. No data here.
import { redirect } from "next/navigation";
import { KELUARGA_HREF } from "./target";

// Only a redirect: there is no shell to paint, so Next does not check this segment for an instant one.
export const instant = false;

export default function KeluargaPage() {
  redirect(KELUARGA_HREF);
}
