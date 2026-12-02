import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

// Hybrid shadcn/ui Admin Dashboard button (DESIGN.md + design/admin-contract.json):
// Desktop precision (36 px default / 32 px sm / 40 px lg, rounded-lg) with touch-friendly
// >= 44 px targets on mobile (< 768 px). One tinted (default) button per view; destructive
// uses soft red fill + danger text (UI-13). Light only.
const buttonVariants = cva(
  "group/button inline-flex max-w-full shrink-0 items-center justify-center gap-2 rounded-lg border border-transparent text-sm font-medium text-center whitespace-normal transition-[background-color,border-color,color,opacity] duration-[var(--dur-press)] outline-none select-none cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:text-[var(--label-3)] aria-disabled:pointer-events-none aria-disabled:text-[var(--label-3)] [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        // The one prominent action of a view.
        default:
          "bg-primary text-primary-foreground shadow-xs hover:bg-tint-pressed active:bg-tint-pressed disabled:bg-secondary aria-disabled:bg-secondary",
        // Plain actions: tinted text, no fill.
        plain: "bg-transparent text-primary hover:bg-accent",
        secondary:
          "border-border bg-secondary text-secondary-foreground hover:bg-secondary-pressed active:bg-secondary-pressed",
        outline:
          "border-border bg-background text-foreground shadow-xs hover:bg-muted",
        ghost: "bg-transparent text-foreground hover:bg-muted",
        // Destructive: red text on a soft fill, never the prominent style (UI-13).
        destructive:
          "bg-danger-soft text-destructive hover:bg-danger-pressed active:bg-danger-pressed disabled:bg-secondary aria-disabled:bg-secondary",
        link: "h-auto min-h-[var(--target)] text-primary underline-offset-4 hover:underline",
      },
      size: {
        xs: "h-7 px-2 text-xs max-md:min-h-[36px] pointer-coarse:min-h-11",
        sm: "h-8 px-3 text-sm max-md:min-h-[44px]",
        default: "h-9 px-4 text-sm max-md:min-h-[44px] [&[data-variant=link]]:px-0",
        lg: "h-10 px-5 text-sm font-semibold w-full max-md:min-h-[44px]",
        icon: "size-9 max-md:size-[44px]",
        "icon-sm": "size-8 max-md:size-[44px]",
        "icon-xs": "size-7 max-md:size-[36px]",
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
  const Comp = asChild ? Slot.Root : "button"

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
