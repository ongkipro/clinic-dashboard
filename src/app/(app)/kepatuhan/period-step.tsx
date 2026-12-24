// The way to the period before and after, on Mutu Layanan and Rekap untuk Dinas.
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "../../../components/ui/button";

type To = { href: string; label: string } | null;
const cls = `${buttonVariants({ variant: "outline", size: "sm" })} no-underline`;
export const PeriodStep = ({ label, older, newer }: { label: string; older: To; newer: To }) => (
  <nav aria-label={label} className="flex flex-wrap gap-2">
    {older && <Link href={older.href} className={cls}><ChevronLeft aria-hidden="true" />{older.label}</Link>}
    {newer && <Link href={newer.href} className={cls}>{newer.label}<ChevronRight aria-hidden="true" /></Link>}
  </nav>
);
