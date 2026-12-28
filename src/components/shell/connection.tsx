"use client";
// The line that says the connection is gone. With `experimental.useOffline` (next.config.ts) a save, a page and a search that could not reach the
// server wait and go out again by themselves, so the form stays as it was typed; without it the error page took its place. The second sending
// carries the form's own key: when only the answer was lost, the server gives the stored answer and nothing is saved twice (lib/command.ts).
// Mounted once in the root layout: the sending again holds for every page, so the line does too (clinic, vendor console, sign-in, public).
// It stands at the upper edge of the window and covers nothing: its height is --notice, the page begins that much lower, and what sticks to or
// hangs from the upper edge (top bars, menus, sheets, table heads, side columns) counts it.
import { WifiOff } from "lucide-react";
import { useOffline } from "next/offline";
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { onStuck, stuck } from "../../lib/resend";

// The screens on a wall say it themselves, in letters for a waiting room; nobody types there, so this line has nothing to add.
export const SCREEN = /^\/layar-(antrean|kehadiran)\//;

export function Connection() {
  const offline = useOffline();
  const cut = useSyncExternalStore(onStuck, stuck, () => false); // the server is there, this sending is cut off each time
  const shown = (offline || cut) && !SCREEN.test(window.location.pathname); // both are false on the server and in the first render, so window is not read there
  const line = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const p = line.current;
    if (!shown || !p) return;
    const root = document.documentElement.style;
    const measure = () => root.setProperty("--notice", `${p.offsetHeight}px`);
    measure();
    const size = new ResizeObserver(measure); // a turned tablet, larger text
    size.observe(p);
    return () => {
      size.disconnect();
      root.removeProperty("--notice");
    };
  }, [shown]);
  return (
    <div role="status" data-slot="connection" className="h-[var(--notice,0px)] print:hidden">
      {shown && (
        <p ref={line} className="pointer-events-none fixed inset-x-0 top-0 z-[60] m-0 flex items-start justify-center gap-2 border-b border-warning/30 bg-warning-soft px-4 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-2 text-sm font-medium text-warning">
          <WifiOff aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{cut && navigator.onLine
            ? "Kiriman Anda belum sampai dan dicoba lagi sendiri. Kalau tetap begini, salin dulu isian Anda, lalu muat ulang halaman dan periksa apakah sudah tersimpan."
            : "Koneksi terputus. Jangan tutup halaman ini: isian Anda masih ada, dan yang sudah Anda simpan terkirim sendiri begitu tersambung lagi."}</span>
        </p>
      )}
    </div>
  );
}
