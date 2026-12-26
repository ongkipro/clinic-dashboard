"use client"
// The <button> behind ui/button.tsx, in a file of its own because it reads the form's state: button.tsx stays importable from
// Server Components, which call buttonVariants().
import * as React from "react"
import { useFormStatus } from "react-dom"
import { useHeldWhile } from "./one-send"

/** What a button says while it sends (a turning mark and the words), or as its result (`mark`), on one line: .working in layer.css. */
export function Working({ mark, children }: { mark?: React.ReactNode; children: React.ReactNode }) {
  return (
    <span className="working">
      {mark ?? <svg viewBox="0 0 24 24" aria-hidden="true" className="work"><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="9" pathLength="100" strokeDasharray="30 100" /></svg>}
      <span>{children}</span>
    </span>
  )
}

// Every form marks its submit button unavailable while its action runs; that button is sending, not refused, so it says so
// (aria-busy) and keeps its fill and its box: a press notes the size (--held-w, --held-h), which button.tsx uses while it sends. Until it
// has its answer a further press does nothing. Among several named submits only the one that was pressed is sending.
// lazy: an unnamed submit beside a named one reads as sending for either; give it a name if that ever matters.
export function ButtonElement({ "aria-busy": ariaBusy, onClick, children, ref, ...props }: React.ComponentProps<"button">) {
  const { pending, data } = useFormStatus()
  const own = React.useRef<HTMLButtonElement>(null)
  useHeldWhile(pending, own)
  React.useImperativeHandle(ref, () => own.current as HTMLButtonElement, [])
  const { type, name, value, disabled, "aria-disabled": ariaDisabled } = props
  const inert = disabled || ariaDisabled === true || ariaDisabled === "true"
  const submits = type !== "button" && type !== "reset"
  const pressed = !name || !data || data.getAll(name).includes(String(value ?? ""))
  const busy = ariaBusy ?? ((pending && inert && submits && pressed) || undefined)
  const working = busy === true || busy === "true"
  return (
    <button
      ref={own}
      aria-busy={busy}
      {...props}
      onClick={(e) => {
        if (working) return e.preventDefault()
        if (!inert) {
          const { width, height } = getComputedStyle(e.currentTarget) // without the scale of the press
          e.currentTarget.style.setProperty("--held-w", width)
          e.currentTarget.style.setProperty("--held-h", height)
        }
        onClick?.(e)
      }}
    >
      {working ? <Working>{children}</Working> : children}
    </button>
  )
}
