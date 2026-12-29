import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"
import { ButtonElement } from "./button-element"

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
const FLAT =
  "disabled:not-aria-busy:text-muted-foreground disabled:not-aria-busy:shadow-none aria-disabled:not-aria-busy:text-muted-foreground aria-disabled:not-aria-busy:shadow-none"
const UNAVAILABLE = `${FLAT} disabled:not-aria-busy:border-border disabled:not-aria-busy:bg-transparent aria-disabled:not-aria-busy:border-border aria-disabled:not-aria-busy:bg-transparent`
const QUIET = "border-transparent disabled:not-aria-busy:text-muted-foreground aria-disabled:not-aria-busy:text-muted-foreground"
const buttonVariants = cva(
  "group/button press inline-flex max-w-full shrink-0 items-center justify-center gap-2 rounded-md border text-sm font-medium text-center has-[>svg:first-child]:text-left whitespace-normal outline-none select-none cursor-pointer focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:not-aria-busy:pointer-events-none aria-disabled:not-aria-busy:pointer-events-none aria-busy:cursor-progress aria-busy:px-1.5 aria-busy:min-w-[var(--held-w)] aria-busy:max-w-[var(--held-w)] aria-busy:h-[var(--held-h)] [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        // The one prominent action of a view.
        default:
          `print:hidden border-transparent bg-primary text-primary-foreground shadow-[var(--e-accent)] hover:bg-tint-pressed active:bg-tint-active aria-busy:bg-tint-active ${UNAVAILABLE}`,
        // Plain actions: tinted text, no fill.
        plain: `bg-transparent text-primary hover:bg-accent active:bg-tint-select-hover active:text-tint-active aria-busy:bg-tint-select-hover aria-busy:text-tint-active ${QUIET}`,
        secondary:
          `print:hidden border-transparent bg-secondary text-secondary-foreground contrast-more:border-support-border hover:bg-secondary-pressed active:bg-support-active aria-busy:bg-support-active ${UNAVAILABLE}`,
        outline:
          `not-[[aria-haspopup=menu]]:print:hidden border-border bg-background text-foreground shadow-xs hover:bg-accent active:bg-pressed aria-busy:bg-pressed aria-expanded:bg-pressed ${UNAVAILABLE}`,
        ghost: `bg-transparent text-foreground hover:bg-accent active:bg-pressed aria-busy:bg-pressed aria-expanded:bg-pressed ${QUIET}`,
        // Destructive: red text on a soft fill, never the prominent style (UI-13).
        destructive:
          `print:hidden border-transparent bg-danger-soft text-destructive hover:bg-danger-pressed active:bg-danger-active aria-busy:bg-danger-active ${UNAVAILABLE}`,
        link: `h-auto min-h-[var(--target)] text-primary underline-offset-4 hover:underline active:scale-100 active:text-tint-active aria-busy:text-tint-active ${QUIET}`,
        // The result of a press, for a moment and in the same box: not a control, but it catches a second press.
        said: "border-transparent bg-success-soft text-success cursor-default pointer-events-auto! px-1.5! min-w-[var(--held-w)] max-w-[var(--held-w)] h-[var(--held-h)]!",
      },
      size: {
        sm: "h-fit min-h-8 px-3 py-1 text-sm has-[>svg]:px-2.5 max-md:min-h-[44px]",
        default: "h-fit min-h-9 px-4 py-1 text-sm has-[>svg]:px-3 max-md:min-h-[44px] [&[data-variant=link]]:px-0",
        lg: "h-fit min-h-10 px-6 py-1 text-sm w-full has-[>svg]:px-4 max-md:min-h-[44px]",
        icon: "print:hidden size-9 max-md:size-[44px]",
        "icon-sm": "print:hidden size-8 max-md:size-[44px]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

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
