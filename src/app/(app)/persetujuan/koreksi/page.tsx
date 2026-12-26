// Koreksi Rekam Medis: the address of an old menu row. Late record corrections ended with 0169, so the row left the menu (AU-money-30) and the address sends on to the inbox.
import { redirect } from "next/navigation";
import { KOREKSI_HREF } from "./target";

// Only a redirect: there is no shell to paint, so Next does not check this segment for an instant one.
export const instant = false;

export default function KoreksiPage() {
  redirect(KOREKSI_HREF);
}
