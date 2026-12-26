// Apotek (UX-10, 19:134): lands on Siapkan.
import { redirect } from "next/navigation";

// Only a redirect: there is no shell to paint, so Next does not check this segment for an instant one.
export const instant = false;

export default function ApotekPage() {
  redirect("/apotek/siapkan");
}
