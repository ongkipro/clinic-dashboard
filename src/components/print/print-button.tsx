"use client";
// Opens the browser's print dialog; print.css leaves only the PrintDocument on the paper.
import { Printer } from "lucide-react";
import { Button } from "../ui/button";

export function PrintButton({ children = "Cetak" }: { children?: string }) {
  return (
    <Button type="button" variant="outline" className="justify-self-start" onClick={() => window.print()}>
      <Printer aria-hidden="true" /> {children}
    </Button>
  );
}
