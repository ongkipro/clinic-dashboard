"use client";
// Opens the browser's print dialog; print.css leaves only the PrintDocument on the paper. On the page of a sheet it is the one main action, so it is
// the filled button; `second` where another action is.
import { Printer } from "lucide-react";
import { Button } from "../ui/button";

export function PrintButton({ children = "Cetak", second = false }: { children?: string; second?: boolean }) {
  return (
    <Button type="button" variant={second ? "outline" : "default"} className="justify-self-start print:hidden" onClick={() => window.print()}>
      <Printer aria-hidden="true" /> {children}
    </Button>
  );
}
