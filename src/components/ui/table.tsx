"use client"
import * as React from "react"
import { cn } from "cn"
import { markMore, TRACK_FADE } from "./tab-row"

// One rule for every table: a row reacts to the pointer only when its first cell holds a link, and then the whole row opens that link. The link
// itself stays as it is: the keyboard and a screen reader meet one link, text can be selected by dragging, Ctrl or Cmd opens a new tab. A cell
// with a link or control of its own does not open the row, so a press just beside a button does nothing. No link laid over the row: Safari does
// not hold one inside a table row, and it would take the text from the pointer.
const ACTS = "[tbody_&]:has-[>:first-child_a[href]]:hover:bg-accent [tbody_&]:has-[>:first-child_a[href]]:cursor-pointer [&>:has(button,input,select,textarea,label,summary)]:cursor-auto [&>:not(:first-child):has(a)]:cursor-auto"
const CONTROL = "button, input, select, textarea, label, summary"

function openRow(e: React.MouseEvent<HTMLElement>) {
  const at = e.target as Element
  if (e.defaultPrevented || !e.currentTarget.contains(at)) return // a menu or dialog of the row stands elsewhere in the page
  const cell = at.closest(`a, ${CONTROL}, td, th`)
  const link = cell?.closest("tbody > tr")?.querySelector<HTMLAnchorElement>(":scope > :first-child a[href]")
  if (!cell?.matches("td, th") || !link || cell.querySelector(cell.contains(link) ? CONTROL : `a, ${CONTROL}`) || window.getSelection()?.toString()) return
  const { detail, ctrlKey, metaKey, shiftKey, altKey } = e
  link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window, detail, ctrlKey, metaKey, shiftKey, altKey }))
}

// The side that hides columns fades out. Where the buttons of a row stay in view at the right (data-table.tsx), they carry the mark instead: a line and a shadow.
const FADE = `print:[mask-image:none]! ${TRACK_FADE} [&:has([data-stays])]:[mask-image:none]!`

// containerClassName: a caller whose head sticks replaces the scroll box (DataTable).
function Table({ className, containerClassName, scrollLabel, ...props }: React.ComponentProps<"table"> & { containerClassName?: string; scrollLabel?: string }) {
  const box = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const el = box.current
    if (!el) return
    const mark = () => markMore(el)
    const sizes = new ResizeObserver(mark) // also calls once at the start
    for (const e of [el, ...el.children]) sizes.observe(e)
    el.addEventListener("scroll", mark, { passive: true })
    return () => {
      sizes.disconnect()
      el.removeEventListener("scroll", mark)
    }
  }, [])
  return (
    <div
      ref={box}
      data-slot="table-container"
      className={cn("group/box relative w-full min-w-0 overflow-x-auto", FADE, containerClassName, scrollLabel && "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring")}
      tabIndex={scrollLabel ? 0 : undefined}
      role={scrollLabel ? "region" : undefined}
      aria-label={scrollLabel}
      onClick={openRow}
    >
      <table
        data-slot="table"
        className={cn("w-full caption-bottom border-collapse text-sm", className)}
        {...props}
      />
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("[&_tr]:border-b [&_tr]:border-border", className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t border-border bg-muted/50 font-medium [&>tr]:last:border-b-0",
        className
      )}
      {...props}
    />
  )
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b border-border transition-colors has-aria-expanded:bg-accent data-[state=selected]:bg-tint-select",
        ACTS,
        className
      )}
      {...props}
    />
  )
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-10 px-3 text-left align-middle text-sm font-medium whitespace-nowrap text-foreground [&:has([role=checkbox])]:pr-0",
        className
      )}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "h-13 px-3 py-2 align-middle text-sm print:h-auto [&:has([role=checkbox])]:pr-0",
        className
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-4 text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}
