"use client"

import * as React from "react"
import { cn } from "cn"
import { usePathname } from "next/navigation"
import { Drawer as DrawerPrimitive } from "vaul"
import { SUBJECT_CLASS, type Subject } from "../../styles/subject"
import { AREA_ICON } from "../art/icons"
import { areaAt, subjectOf } from "../shell/nav"
import { unfoldFrom } from "./layer-press"
import { Tile } from "./tile"
import { useIsMobile } from "./use-mobile"

// A sheet from below on a phone, where it follows the finger and closes on a flick or half way; a card at the right on a wider screen,
// which unfolds from the pressed control and is not dragged: vaul would take a mouse selection inside a field for a drag. It is one
// vaul root for both, so what was typed stays when a tablet is turned.
function Drawer({
  direction,
  handleOnly,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Root>) {
  const phone = useIsMobile()
  const side = direction ?? (phone ? "bottom" : "right")
  return <DrawerPrimitive.Root data-slot="drawer" direction={side} closeThreshold={0.5} handleOnly={handleOnly ?? side === "right"} {...props} />
}

function DrawerTrigger({
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Trigger>) {
  return <DrawerPrimitive.Trigger data-slot="drawer-trigger" {...props} />
}

function DrawerPortal({
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Portal>) {
  return <DrawerPrimitive.Portal data-slot="drawer-portal" {...props} />
}

function DrawerClose({
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Close>) {
  return <DrawerPrimitive.Close data-slot="drawer-close" {...props} />
}

function DrawerOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Overlay>) {
  return (
    <DrawerPrimitive.Overlay
      data-slot="drawer-overlay"
      className={cn(
        "overlay-scrim fixed inset-0 z-50",
        className
      )}
      {...props}
    />
  )
}

// Opening moves the focus to the sheet's title: a screen reader reads it, Tab goes to the first control and a phone's keyboard stays
// closed. vaul leaves the focus on the button behind the sheet, and Radix keeps Tab inside only once the focus is there.
function DrawerContent({
  className,
  children,
  onOpenAutoFocus,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Content>) {
  const phone = useIsMobile()
  return (
    <DrawerPortal data-slot="drawer-portal">
      <DrawerOverlay />
      <DrawerPrimitive.Content
        data-slot="drawer-content"
        ref={unfoldFrom}
        onOpenAutoFocus={(e) => {
          onOpenAutoFocus?.(e)
          if (e.defaultPrevented) return
          const sheet = e.currentTarget as HTMLElement
          ;(sheet.querySelector<HTMLElement>('[data-slot="drawer-title"]') ?? sheet).focus({ preventScroll: true })
        }}
        className={cn(
          !phone && "overlay-sheet",
          "group/drawer-content fixed z-50 flex h-auto flex-col bg-popover text-base text-popover-foreground shadow-lg outline-none data-[vaul-drawer-direction=bottom]:inset-x-0 data-[vaul-drawer-direction=bottom]:bottom-0 data-[vaul-drawer-direction=bottom]:max-h-[92dvh] data-[vaul-drawer-direction=bottom]:rounded-t-[var(--radius-sheet)] data-[vaul-drawer-direction=bottom]:border-t data-[vaul-drawer-direction=bottom]:border-transparent data-[vaul-drawer-direction=bottom]:pb-[env(safe-area-inset-bottom)] data-[vaul-drawer-direction=left]:inset-y-0 data-[vaul-drawer-direction=left]:left-0 data-[vaul-drawer-direction=left]:w-3/4 data-[vaul-drawer-direction=left]:rounded-r-xl data-[vaul-drawer-direction=left]:border-r data-[vaul-drawer-direction=right]:top-[calc(0.5rem+var(--notice,0px))] data-[vaul-drawer-direction=right]:bottom-2 data-[vaul-drawer-direction=right]:right-2 data-[vaul-drawer-direction=right]:w-[min(27.5rem,calc(100vw-1rem))] data-[vaul-drawer-direction=right]:overflow-hidden data-[vaul-drawer-direction=right]:rounded-xl data-[vaul-drawer-direction=right]:border data-[vaul-drawer-direction=right]:border-transparent data-[vaul-drawer-direction=right]:after:hidden data-[vaul-drawer-direction=right]:[&>:last-child]:max-h-none data-[vaul-drawer-direction=right]:[&>:last-child]:min-h-0 data-[vaul-drawer-direction=right]:[&>:last-child]:flex-1 data-[vaul-drawer-direction=right]:[&>:last-child]:content-start data-[vaul-drawer-direction=top]:inset-x-0 data-[vaul-drawer-direction=top]:top-0 data-[vaul-drawer-direction=top]:mb-24 data-[vaul-drawer-direction=top]:max-h-[80vh] data-[vaul-drawer-direction=top]:rounded-b-xl data-[vaul-drawer-direction=top]:border-b data-[vaul-drawer-direction=left]:sm:max-w-sm",
          className
        )}
        {...props}
      >
        <div aria-hidden="true" className="absolute inset-x-0 top-2 z-10 mx-auto hidden h-[5px] w-9 shrink-0 rounded-full bg-[var(--label-3)] group-data-[vaul-drawer-direction=bottom]/drawer-content:block" />
        {children}
      </DrawerPrimitive.Content>
    </DrawerPortal>
  )
}

// The head: the solid tile of the page the sheet belongs to, on its pale colour. A sheet about another thing names its own icon and
// subject; icon={null} draws none.
function DrawerHeader({ className, icon, subject, children, ...props }: React.ComponentProps<"div"> & {
  icon?: React.ComponentProps<typeof Tile>["icon"] | null
  subject?: Subject
}) {
  const path = usePathname() ?? ""
  const about = subject ?? subjectOf(path)
  const Icon = icon === undefined ? (AREA_ICON[areaAt(path) as keyof typeof AREA_ICON] ?? AREA_ICON.saya) : icon
  return (
    <div data-slot="drawer-head" className={cn("@container/head shrink-0 rounded-t-[inherit] bg-linear-to-b from-[var(--c-foot)] to-popover print:bg-none", SUBJECT_CLASS[about])}>
      <div
        data-slot="drawer-header"
        className={cn(
          "flex items-start gap-3 p-4 text-left group-data-[vaul-drawer-direction=bottom]/drawer-content:pt-6 group-data-[vaul-drawer-direction=right]/drawer-content:flex-col",
          className
        )}
        {...props}
      >
        {Icon && <Tile icon={Icon} subject={about} size="lg" solid />}
        <div className="flex min-w-0 flex-col gap-1">{children}</div>
      </div>
    </div>
  )
}

function DrawerFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-footer"
      className={cn("mt-auto flex flex-col gap-2 p-4", className)}
      {...props}
    />
  )
}

function DrawerTitle({
  className,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Title>) {
  return (
    <DrawerPrimitive.Title
      data-slot="drawer-title"
      tabIndex={-1}
      className={cn(
        "text-xl leading-7 font-semibold text-foreground outline-none",
        className
      )}
      {...props}
    />
  )
}

function DrawerDescription({
  className,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Description>) {
  return (
    <DrawerPrimitive.Description
      data-slot="drawer-description"
      // large text on a phone: the title and two lines, the rest scrolls here, so the fields below keep the sheet
      className={cn("text-sm text-muted-foreground group-data-[vaul-drawer-direction=bottom]/drawer-content:@max-[18rem]/head:max-h-[2.5lh] group-data-[vaul-drawer-direction=bottom]/drawer-content:@max-[18rem]/head:overflow-y-auto", className)}
      {...props}
    />
  )
}

export {
  Drawer,
  DrawerPortal,
  DrawerOverlay,
  DrawerTrigger,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerFooter,
  DrawerTitle,
  DrawerDescription,
}
