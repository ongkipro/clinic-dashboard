"use client";
// Other pages link to a section of a branch by its hash (/pengaturan/cabang/<id>#izin), which the server never sees: this opens its tab.
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { TABS, type TabId } from "../labels";

export function OpenSection({ tab }: { tab: TabId }) {
  const router = useRouter();
  useEffect(() => {
    const section = window.location.hash.slice(1);
    const to = TABS.find((t) => (t.sections as readonly string[]).includes(section));
    // The first section of a tab needs no hash: it would scroll the title away.
    if (to && to.id !== tab) router.replace(`${window.location.pathname}?bagian=${to.id}${to.sections[0] === section ? "" : `#${section}`}`);
  }, [router, tab]);
  return null;
}
