"use client";
// "Cetak Struk" in the answer to a payment (DECIDED-q-ux UX-6): one press to the browser's print window. The print rules belong to the receipt
// page, so the button opens it with ?cetak=1 and the page starts the print (struk/[receiptId]/print.tsx). `main`: nothing is left to pay, so
// this is the next step and has the focus. Never automatic: not every patient wants paper.
import { Printer } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { buttonVariants } from "../../../components/ui/button";

export function PrintSlip({ receipt, main = false, size }: { receipt: string; main?: boolean; size?: "sm" }) {
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (main) link.current?.focus({ preventScroll: true });
  }, [main, receipt]);
  return (
    <Link ref={link} href={`/kasir/struk/${receipt}?cetak=1`} className={`${buttonVariants({ variant: main ? "default" : "outline", size })} no-underline`}>
      <Printer aria-hidden="true" /> Cetak Struk
    </Link>
  );
}
