"use client";
// HYG-AUDIT-36: browser print of the receipt on the thermal printer (the print rules in globals.css keyed on
// section[data-print="struk"]); "Buka PDF Struk" stays the A4 PDF until renderPdf takes a page size (E1-11).
import { Printer } from "lucide-react";
import { Button } from "../../../../../components/ui/button";

// second: the page's main button is another one (a remainder is still to be paid).
export function PrintReceipt({ second = false }: { second?: boolean }) {
  return (
    <Button type="button" variant={second ? "outline" : "default"} onClick={() => window.print()}>
      <Printer aria-hidden="true" /> Cetak ke Printer Struk
    </Button>
  );
}
