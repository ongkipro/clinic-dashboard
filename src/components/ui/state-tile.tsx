"use client";
// The plate of an empty state: the 64 px tile in the colour of the page's subject, which only the address knows (subjectOf in shell/nav.ts).
import { Inbox, Search, SearchX } from "lucide-react";
import { usePathname } from "next/navigation";
import { subjectOf } from "../shell/nav";
import { Tile } from "./tile";

const ICON = { empty: Inbox, filtered: SearchX, search: Search } as const;

export function StateTile({ of }: { of: keyof typeof ICON }) {
  return <Tile icon={ICON[of]} subject={subjectOf(usePathname() ?? "")} size="xl" />;
}
