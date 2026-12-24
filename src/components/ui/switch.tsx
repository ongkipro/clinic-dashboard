"use client"

import * as React from "react"
import { cn } from "cn"
import { Switch as SwitchPrimitive } from "radix-ui"

function Switch({
  className,
  size = "default",
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root> & {
  size?: "sm" | "default"
}) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        "peer group/switch relative inline-flex shrink-0 items-center rounded-full border border-transparent transition-colors duration-[var(--dur-press)] active:duration-0 outline-none group-has-[:focus-visible]/field-label:border-transparent group-has-[:focus-visible]/field-label:ring-0 after:absolute after:-inset-x-3 after:-inset-y-2 pointer-coarse:after:-inset-y-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-[size=default]:h-[1.15rem] data-[size=default]:w-8 data-[size=sm]:h-3.5 data-[size=sm]:w-6 data-[state=checked]:bg-primary data-[state=checked]:hover:bg-tint-pressed data-[state=checked]:active:bg-tint-active forced-colors:data-[state=checked]:bg-[Highlight]! data-[state=unchecked]:bg-input data-[state=unchecked]:hover:bg-input-hover data-disabled:cursor-not-allowed data-disabled:data-[state=unchecked]:bg-[var(--separator)]! data-disabled:data-[state=checked]:bg-muted-foreground!",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="knob pointer-events-none block shrink-0"
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
