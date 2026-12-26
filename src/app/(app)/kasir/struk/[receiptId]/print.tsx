"use client";
// HYG-AUDIT-36: browser print of the receipt on the thermal printer (the print rules in globals.css keyed on
// section[data-print="struk"]); "Buka PDF Struk" stays the A4 PDF until renderPdf takes a page size (E1-11).
import { Printer, X } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";
import { Button } from "../../../../../components/ui/button";

// second: the page's main button is another one (a remainder is still to be paid).
export function PrintReceipt({ second = false, label = "Cetak ke Printer Struk" }: { second?: boolean; label?: string }) {
  return (
    <Button type="button" variant={second ? "outline" : "default"} onClick={() => window.print()}>
      <Printer aria-hidden="true" /> {label}
    </Button>
  );
}

/** ?cetak=1: the person pressed "Cetak Struk" after a payment, so the print window opens by itself, once. The address loses the word first: a
 *  reload, the way back or a shared address prints nothing. */
export function PrintOnce() {
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const at = new URL(window.location.href);
      if (!at.searchParams.has("cetak")) return;
      at.searchParams.delete("cetak");
      window.history.replaceState(window.history.state, "", at);
      window.print();
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return null;
}

// What to set once on this computer; it goes when it was read, and stays away on this device.
const KEY = "kasir.printer-siap";
const listeners = new Set<() => void>();
const known = () => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return true;
  }
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export function PrinterHelp() {
  const read = useSyncExternalStore(subscribe, known, () => true);
  if (read) return null;
  return (
    <div role="note" className="flex w-full min-w-0 items-start gap-2 rounded-[var(--radius-group)] border border-border bg-card p-[16px] text-sm print:hidden">
      <div className="grid min-w-0 flex-1 gap-1">
        <p className="m-0 font-medium">Pertama kali mencetak di perangkat ini</p>
        <ol className="m-0 grid list-decimal gap-0.5 pl-4 text-muted-foreground">
          <li>Di jendela cetak, pilih printer struk dan kertasnya: 58 atau 80 mm.</li>
          <li>Buka setelan lainnya, matikan &quot;Header dan footer&quot;.</li>
          <li>Cetak satu struk untuk mencoba.</li>
        </ol>
      </div>
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Tutup petunjuk printer" onClick={() => {
        try {
          localStorage.setItem(KEY, "1");
        } catch {
          // no storage: it stays until the page is left
        }
        listeners.forEach((l) => l());
      }}><X aria-hidden="true" /></Button>
    </div>
  );
}
