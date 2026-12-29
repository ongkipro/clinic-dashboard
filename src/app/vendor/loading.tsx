"use client";
// Loading state of every console page (10 State Copy Patterns: skeleton only, no text; UI-5). It mirrors the console frame (sidebar from 700 px, top
// bar, title and three blocks) so the layout does not jump when the page streams in. Static, no animation. The entry screens have no such frame:
// they wait on an empty page, never behind the sidebar of somebody who is not signed in yet.
import { usePathname } from "next/navigation";
import f from "../../components/shell/shell.module.css";
import { HEAD_LINE } from "../../components/templates/tiers";
import { Skeleton } from "../../components/ui/skeleton";
import { ShellFrame } from "./_lib/rail";

const ENTRY = /^\/vendor\/(masuk|verifikasi|aktifkan-2fa|pulihkan|undangan)(\/|$)/;

export default function VendorLoading() {
  if (ENTRY.test(usePathname() ?? "")) return <div role="status" aria-busy="true" aria-label="Memuat halaman" />;
  return (
    <ShellFrame role="status" aria-busy="true" aria-label="Memuat halaman">
      <div className={f.sidebar} aria-hidden="true" />
      <div className={f.main}>
        <div className={f.topbar} aria-hidden="true" />
        <div className={f.content}>
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4" aria-hidden="true">
            <div className={HEAD_LINE}>
              <Skeleton className="mt-px size-[44px] shrink-0 rounded-[10px] max-[699px]:hidden low:-my-1" />
              <div className="grid min-w-0 flex-1 pt-0.5"><Skeleton className="my-1 h-6 w-48" /><Skeleton className="my-0.5 h-4 w-80 max-w-full low:hidden" /></div>
            </div>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        </div>
      </div>
    </ShellFrame>
  );
}
