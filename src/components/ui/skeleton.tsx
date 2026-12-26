import { cn } from "cn"

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  // Flat and still: nothing loops (DESIGN.md Motion).
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn("rounded-md bg-muted", className)}
      {...props}
    />
  )
}

export { Skeleton }
