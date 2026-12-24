"use client";
// Cetak Ringkasan (19:118 "cetak ringkasan"; T-085 plan: "print stylesheet, no PDF route needed"). The browser's print dialog
// over the shift page; the print rules hide the app shell (sidebar, header, tab bar) and every element marked print:hidden.
// The shell lives outside this lane, so the rules are page-scoped here (the app CSP allows inline styles: style-src 'unsafe-inline').
import { Printer } from "lucide-react";
import { Button } from "../../../../components/ui/button";

// The shell root carries data-collapsed (shell.tsx); its 256/48 px sidebar column collapses so the summary uses the full page.
// The count section (#hitung) is not part of the printed summary.
const PRINT_CSS = `@media print {
  [data-slot="sidebar-container"], [data-slot="shell-header"], nav[aria-label="Tab"], [data-print-hide] { display: none !important; }
  #hitung { display: none !important; }
  [data-collapsed] { display: block !important; background: #fff !important; }
  #konten { padding: 0 !important; }
}`;

export function PrintSummary() {
  return (
    <>
      <style>{PRINT_CSS}</style>
      <Button type="button" variant="outline" className="print:hidden" onClick={() => window.print()}>
        <Printer aria-hidden="true" /> Cetak Ringkasan
      </Button>
    </>
  );
}
