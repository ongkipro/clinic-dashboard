// Pure button class variants (no client component or Radix import), so server-only public pages can style links without pulling button-element.tsx.
import { cva } from "class-variance-authority"

const FLAT =
  "disabled:not-aria-busy:text-muted-foreground disabled:not-aria-busy:shadow-none aria-disabled:not-aria-busy:text-muted-foreground aria-disabled:not-aria-busy:shadow-none"
const UNAVAILABLE = `${FLAT} disabled:not-aria-busy:border-border disabled:not-aria-busy:bg-transparent aria-disabled:not-aria-busy:border-border aria-disabled:not-aria-busy:bg-transparent`
const QUIET = "border-transparent disabled:not-aria-busy:text-muted-foreground aria-disabled:not-aria-busy:text-muted-foreground"

export const buttonVariants = cva(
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
