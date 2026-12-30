"use client";
// What stands behind the code, each part loaded only when the page draws it: before the code a phone gets otp-flow.tsx alone (CLINIC-SITE.md 7).
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import type { Answers } from "../../../../modules/crm/patient-page/page";

// An opened part whose code is still on its way says so: on a slow phone an empty panel looks broken.
const waiting = () => <p role="status" className="m-0 text-[var(--label-2)]">Memuat…</p>;

export const AskForm = dynamic(() => import("./forms").then((m) => m.AskForm));
export const Instructions = dynamic(() => import("./forms").then((m) => m.Instructions));
export const LeavePage = dynamic(() => import("./forms").then((m) => m.LeavePage));
export const PayDeposit = dynamic(() => import("./forms").then((m) => m.PayDeposit));
export const PrevisitForm = dynamic(() => import("./forms").then((m) => m.PrevisitForm), { loading: waiting });
export const ProductsAgain = dynamic(() => import("./products-again").then((m) => m.ProductsAgain));
export const VisitActions = dynamic(() => import("./visit-actions").then((m) => m.VisitActions));
export const OnlineCheckForm = dynamic(() => import("./online-check").then((m) => m.OnlineCheckForm), { loading: waiting });

/** Mounts OnlineCheckForm (and its photo encoder) only when the patient opens the disclosure. */
export function OnlineCheckDisclosure({ token, phone, hours }: { token: string; phone: string | null; hours: number }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => { if (ref.current?.open) setShown(true); }, []);
  return (
    <details ref={ref} onToggle={(e) => { if (e.currentTarget.open) setShown(true); }}>
      <summary className="min-h-[var(--target)] cursor-pointer content-center font-semibold text-tint-ink">Kirim Cek Baru</summary>
      {shown && <div className="pt-3"><OnlineCheckForm token={token} phone={phone} hours={hours} /></div>}
    </details>
  );
}

/** Mounts PrevisitForm only when the patient opens Ubah Jawaban. */
export function PrevisitDisclosure({ token, female, before }: { token: string; female: boolean; before: Answers | null }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => { if (ref.current?.open) setShown(true); }, []);
  return (
    <details ref={ref} onToggle={(e) => { if (e.currentTarget.open) setShown(true); }}>
      <summary className="min-h-[var(--target)] cursor-pointer content-center font-semibold text-tint-ink">Ubah Jawaban</summary>
      {shown && <div className="pt-3"><PrevisitForm token={token} female={female} before={before} /></div>}
    </details>
  );
}
