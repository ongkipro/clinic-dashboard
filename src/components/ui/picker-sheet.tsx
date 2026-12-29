"use client";

// The sheet from below that a select, a calendar or a clock becomes on a phone (< 768 px): handle, title, one button that closes it. It
// follows the finger from its head and closes on a flick or half way down.
import * as React from "react";
import { cn } from "cn";
import { Dialog as DialogPrimitive } from "radix-ui";
import "./layer-press";
import { usePlainLayers } from "./plain-layers";

/** Handlers for the head of a sheet from below (class overlay-bottom); the sheet is the head's parent. */
export function useSheetDrag(close: () => void) {
  const drag = React.useRef<{ y: number; at: number; sheet: HTMLElement } | null>(null);
  const end = (e: React.PointerEvent, cancelled: boolean) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    delete d.sheet.dataset.drag;
    const y = e.clientY - d.y;
    const speed = y / Math.max(1, e.timeStamp - d.at); // px per ms
    if (!cancelled && (y > d.sheet.offsetHeight / 2 || (speed > 0.5 && y > 24))) close(); // it leaves from where the finger let go
    else d.sheet.style.translate = "";
  };
  return {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      const sheet = e.currentTarget.parentElement;
      if (!sheet || !e.isPrimary || (e.target as Element).closest("button, input, a")) return;
      drag.current = { y: e.clientY, at: e.timeStamp, sheet };
      sheet.dataset.drag = "";
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (drag.current) drag.current.sheet.style.translate = `0 ${Math.max(0, e.clientY - drag.current.y)}px`;
    },
    onPointerUp: (e: React.PointerEvent) => end(e, false),
    onPointerCancel: (e: React.PointerEvent) => end(e, true),
  };
}

export const SheetHandle = ({ className }: { className?: string }) => (
  <div aria-hidden="true" className={cn("mx-auto mt-2.5 mb-1 h-[5px] w-9 shrink-0 rounded-full bg-[var(--label-3)]", className)} />
);

export function PickerSheet({ slot, open, onOpenChange, title, description, closeLabel = "Tutup", onCloseAutoFocus, className, children }: {
  slot: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string; // for a screen reader
  closeLabel?: string;
  onCloseAutoFocus: (e: Event) => void; // back to the field
  className?: string;
  children: React.ReactNode;
}) {
  const drag = useSheetDrag(() => onOpenChange(false));
  const plain = usePlainLayers();
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange} modal={!plain}>
      <DialogPrimitive.Portal>
        {/* Radix draws its scrim only for a modal sheet; this one takes the press and the finger, so the page behind does not move. */}
        {plain ? <div aria-hidden="true" className="overlay-scrim fixed inset-0 z-50 touch-none" /> : <DialogPrimitive.Overlay className="overlay-scrim fixed inset-0 z-50" />}
        <DialogPrimitive.Content
          data-slot={slot}
          onClick={(e) => e.stopPropagation()}
          onCloseAutoFocus={onCloseAutoFocus}
          className={cn(
            "overlay-bottom fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[90dvh] w-full max-w-[40rem] flex-col rounded-t-[var(--radius-sheet)] border-t border-transparent bg-[var(--bg-grouped)] text-foreground shadow-lg outline-none pb-[max(0.75rem,env(safe-area-inset-bottom))]",
            className,
          )}
        >
          <div {...drag} className="shrink-0 touch-none border-b border-border">
            <SheetHandle />
            <div className="flex items-center justify-between gap-3 px-4 py-2.5">
              <DialogPrimitive.Title className="min-w-0 [overflow-wrap:anywhere] text-base font-semibold text-foreground">{title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="sr-only">{description}</DialogPrimitive.Description>
              <DialogPrimitive.Close
                type="button"
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-md px-2 text-sm font-medium text-primary hover:bg-accent active:bg-pressed outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {closeLabel}
              </DialogPrimitive.Close>
            </div>
          </div>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
