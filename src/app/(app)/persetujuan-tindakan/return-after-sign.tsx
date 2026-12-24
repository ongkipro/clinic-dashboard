"use client";
// Back to the room (or the sheet) once a consent is signed (PLAN.md rank 9). `href` is an address lib/return-to.ts accepted. The page counts
// the plans that still need a signature: when that count drops while the page is open, a signature was just saved and the person returns to where
// they came from. An older plan that is still open does not hold them here; the room names what is missing and links back. A page opened with
// nothing left to sign stays.
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

export function ReturnAfterSign({ href, unsigned }: { href: string; unsigned: number }) {
  const router = useRouter();
  const before = useRef(unsigned);
  useEffect(() => {
    if (unsigned < before.current) router.replace(href);
    before.current = unsigned;
  }, [unsigned, href, router]);
  return null;
}
