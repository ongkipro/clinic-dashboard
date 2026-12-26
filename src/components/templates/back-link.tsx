"use client";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useContext } from "react";
import { ListAt } from "./contexts";

/** The way back to the parent page ("‹ Keluhan"): the first control of a detail or form page. From a record to its own list it keeps the filter the list
 *  had, and beside the list it is how the list gets the whole page again. */
export function BackLink({ label, href }: { label: string; href: string }) {
  const list = useContext(ListAt);
  return (
    <Link
      href={list?.query && list.path === href ? `${href}?${list.query}` : href}
      data-slot="page-back"
      className="inline-flex min-h-[var(--target)] min-w-[var(--target)] max-w-full items-center gap-1 justify-self-start text-sm font-medium text-primary no-underline hover:underline"
    >
      <ChevronLeft aria-hidden="true" className="-ml-1 size-4 shrink-0" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
    </Link>
  );
}
