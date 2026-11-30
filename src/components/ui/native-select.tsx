import * as React from "react"
import { cn } from "cn"
import { ChevronDown } from "lucide-react"

function NativeSelect({
  className,
  wrapperClassName,
  ...props
}: React.ComponentProps<"select"> & { wrapperClassName?: string }) {
  return (
    <div
      data-slot="native-select-wrapper"
      className={cn("relative inline-flex w-full min-w-0 items-center", wrapperClassName)}
    >
      <select
        data-slot="native-select"
        className={cn(
          "h-9 max-md:min-h-[44px] w-full min-w-0 appearance-none rounded-lg border border-input bg-background py-1.5 pr-9 pl-3 text-base md:text-sm text-foreground shadow-xs transition-[border-color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20",
          className
        )}
        {...props}
      />
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-2.5 size-4 text-muted-foreground"
      />
    </div>
  )
}

export { NativeSelect }
