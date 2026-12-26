// Which address a sign-in step may lead to (lib/return-to.ts lockedPage): the first words of the pages of the clinic app.
import { NAV } from "../../components/shell/nav";
import { lockedPage } from "../../lib/return-to";

const AREAS = new Set([...NAV.flatMap((g) => g.pages.map((p) => p.href.split(/[/?]/)[1])), "saya"].filter(Boolean));
export const clinicPage = (from: unknown): string => lockedPage(from, AREAS);
