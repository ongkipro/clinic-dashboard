// Papan Klinik (19:39): the Hari Ini board with VisitTrack (one board, T-047 open point 4).
import { redirect } from "next/navigation";

// Only a redirect: there is no shell to paint, so Next does not check this segment for an instant one.
export const instant = false;

export default function Page() {
  redirect("/hari-ini");
}
