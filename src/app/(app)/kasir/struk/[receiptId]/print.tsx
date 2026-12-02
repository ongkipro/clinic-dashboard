"use client";
// HYG-AUDIT-36: browser print of the receipt on the thermal printer (the print rules in globals.css keyed on
// section[data-print="struk"]); "Cetak Struk" stays the A4 PDF until renderPdf takes a page size (E1-11).
import { Printer } from "lucide-react";
import { Button } from "../../../../../components/ui/button";

export function PrintReceipt() {
  return (
    <Button type="button" variant="outline" onClick={() => window.print()}>
      <Printer aria-hidden="true" /> Cetak di Printer Struk
    </Button>
  );
}
