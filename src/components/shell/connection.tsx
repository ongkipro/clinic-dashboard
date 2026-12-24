"use client";
// The line that says the connection is gone. With `experimental.useOffline` (next.config.ts) a save, a page and a search that could not reach the
// server wait and go out again by themselves, so the form stays as it was typed; without it the error page took its place. The second sending
// carries the form's own key: when only the answer was lost, the server gives the stored answer and nothing is saved twice (lib/command.ts).
// Mounted once in the root layout: the sending again holds for every page, so the line does too (clinic, vendor console, sign-in, public).
import { WifiOff } from "lucide-react";
import { useOffline } from "next/offline";
import { useSyncExternalStore } from "react";
import { onStuck, stuck } from "../../lib/resend";

export function Connection() {
  const offline = useOffline();
  const cut = useSyncExternalStore(onStuck, stuck, () => false); // the server is there, this sending is cut off each time
  return (
    <div role="status" data-slot="connection" className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+64px)] z-[60] flex justify-center px-4 print:hidden">
      {(offline || cut) && (
        <p className="m-0 flex max-w-prose items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm font-medium text-warning shadow-lg">
          <WifiOff aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{cut && navigator.onLine
            ? "Kiriman Anda belum sampai dan dicoba lagi sendiri. Kalau tetap begini, salin dulu isian Anda, lalu muat ulang halaman dan periksa apakah sudah tersimpan."
            : "Koneksi terputus. Jangan tutup halaman ini: isian Anda masih ada, dan yang sudah Anda simpan terkirim sendiri begitu tersambung lagi."}</span>
        </p>
      )}
    </div>
  );
}
