"use client";
// Saved links name a section of the record by its hash (/staf/<id>#kredensial), which the server never sees: this opens the tab it stands on now.
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export function HashTab({ tab, of }: { tab: string; /** section id -> tab */ of: Record<string, string> }) {
  const router = useRouter();
  useEffect(() => {
    const section = window.location.hash.slice(1);
    const to = Object.hasOwn(of, section) ? of[section] : tab;
    if (to !== tab) router.replace(`${window.location.pathname}?bagian=${to}#${section}`);
  }, [router, tab, of]);
  return null;
}
