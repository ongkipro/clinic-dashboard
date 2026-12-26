import * as React from "react"
import { cn } from "cn"
import { ChevronDown } from "lucide-react"

function NativeSelect({
  className,
  wrapperClassName,
  clinical = false,
  ...props
}: React.ComponentProps<"select"> & { wrapperClassName?: string; clinical?: boolean }) {
  return (
    <span
      data-slot="native-select-wrapper"
      className={cn("relative inline-flex w-full min-w-0 items-center", wrapperClassName)}
    >
      <select
        data-slot="native-select"
        className={cn(
          clinical ? "min-h-[var(--target-clinical)]" : "min-h-[var(--target)]",
          "w-full min-w-0 appearance-none rounded-md border border-input bg-background py-1.5 pr-9 pl-3 text-[length:var(--control-text)] leading-5 text-foreground shadow-xs transition-[border-color,box-shadow] outline-none hover:border-input-hover focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none aria-invalid:border-destructive",
          className
        )}
        {...props}
      />
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-2.5 size-4 text-muted-foreground"
      />
    </span>
  )
}

export { NativeSelect }
