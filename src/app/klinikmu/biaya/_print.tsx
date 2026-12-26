"use client";
// The one control of /biaya: prints the list of questions (site.css km-print leaves the rest of the page out).
import type { ReactNode } from "react";

export function PrintButton({ className, children }: { className: string; children: ReactNode }) {
  return <button type="button" className={`${className} cursor-pointer`} onClick={() => window.print()}>{children}</button>;
}
