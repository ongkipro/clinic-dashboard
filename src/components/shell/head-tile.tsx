"use client";
// The plate at the title of a page: the icon and colour of its menu area, solid (DESIGN.md Subjects). The app layout hands it to
// TitleTabsProvider, so only pages of the clinic app have it; the vendor console and the public pages do not.
import { usePathname } from "next/navigation";
import { AREA_ICON } from "../art/icons";
import { Tile } from "../ui/tile";
import type { Role } from "../../auth/policy";
import { areaAt, subjectOf } from "./nav";

export function HeadTile({ role }: { role?: Role }) {
  const path = usePathname();
  return <Tile size="lg" solid icon={AREA_ICON[areaAt(path, role) as keyof typeof AREA_ICON] ?? AREA_ICON.saya} subject={subjectOf(path)} />;
}
