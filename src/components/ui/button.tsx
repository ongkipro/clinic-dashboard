import * as React from "react"
import { type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"
import { ButtonElement } from "./button-element"
import { buttonVariants } from "./button-variants"

// The Volum Admin button (DESIGN.md): 36 px (sm 32, lg 40; at least that: a label that wraps makes the button taller, and h-fit,
// unlike h-auto, never lets a taller neighbour stretch it), radius 8, weight 500, 44 px below 768 px. One accent (default) button per
// view; the second choice is outline; destructive is red text on a soft fill (UI-13).
// States (DESIGN.md States): colour fades in .15 s, a press answers in the same frame and the button gives way to .965 (.press in
// styles/layer.css, which also holds its times: no transition utility here). One that cannot be used is white and flat with a muted, readable
// label and a hairline; the reason stands beside it in words. An open one (aria-expanded) stays pressed.
// One that is sending (aria-busy, set by button-element.tsx from the form's own state) keeps its pressed fill and its box, and takes
// further presses without doing anything, so none falls through to what is behind it. `said` is the result of a press (submit-button.tsx).
// Paper has nothing to press: buttons with a fill, an edge or only an icon are not printed. Quiet and link ones stay, they may be a name in a
// row; so does the button of a menu, which says what the list is filtered by ("Status: Semua").

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : ButtonElement

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
