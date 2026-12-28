"use client";
// The ways to pay as buttons, one look for the bill, the online charge and piutang. DESIGN.md Kasir: the chosen one has a dark line and the pressed
// fill (--pressed), never the accent (that is the button that takes the money); one that cannot be used is flat.
import { Banknote, CalendarClock, CreditCard, Landmark, Link2, QrCode, TicketCheck, Wallet } from "lucide-react";
import type { TenderMethod } from "../../../modules/cashier/kasir/kasir";
import { TENDER } from "./labels";

export const chip = (on: boolean) => `press inline-flex min-h-9 max-md:min-h-[44px] pointer-coarse:min-h-[44px] min-w-0 cursor-pointer items-center gap-2 rounded-md border px-3 py-1 text-left text-sm font-medium [&_svg]:size-4 [&_svg]:shrink-0 ${
  on ? "border-foreground bg-pressed text-foreground forced-colors:border-[Highlight]" : "border-border bg-background text-foreground hover:bg-accent active:bg-pressed"
} disabled:cursor-not-allowed disabled:border-border disabled:bg-background disabled:text-muted-foreground disabled:shadow-none`;
export const TENDER_ICON: Record<TenderMethod, React.ReactNode> = {
  cash: <Banknote aria-hidden="true" />, qris: <QrCode aria-hidden="true" />, qris_manual: <QrCode aria-hidden="true" />, edc: <CreditCard aria-hidden="true" />,
  transfer: <Landmark aria-hidden="true" />, va: <Landmark aria-hidden="true" />, payment_link: <Link2 aria-hidden="true" />, balance: <Wallet aria-hidden="true" />, paylater: <CalendarClock aria-hidden="true" />, voucher: <TicketCheck aria-hidden="true" />,
};

export function MethodChips({ label, methods, value, onPick }: { label: string; methods: { method: TenderMethod; available: boolean }[]; value: TenderMethod; onPick: (m: TenderMethod) => void }) {
  return (
    <div role="group" aria-label={label} className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,7rem),1fr))] gap-2">
      {methods.map((t) => (
        <button key={t.method} type="button" disabled={!t.available} aria-pressed={value === t.method} onClick={() => t.method !== value && onPick(t.method)} className={chip(value === t.method)}>
          {TENDER_ICON[t.method]}
          {TENDER[t.method]}
        </button>
      ))}
    </div>
  );
}
