import { cn } from "cn"

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  // Static: DESIGN.md forbids looping animations on admin dashboards.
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
