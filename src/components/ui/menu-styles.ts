// The look of a menu and of its rows, for the Radix menu (dropdown-menu.tsx) and for a menu the browser itself opens (pop-layer.tsx, <details>): the
// console's CSP refuses the style element Radix writes while its layers are open.

export const MENU_BOX = "rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md";
// A row: 32 px, 44 by touch; it answers in its fill only, and the row of a key user has a ring. One that is closed off stays, muted.
export const MENU_ROW =
  "flex min-h-8 cursor-pointer items-center gap-2 rounded-sm py-1.5 text-sm outline-hidden select-none max-md:min-h-[44px] pointer-coarse:min-h-[44px] focus:bg-accent focus:text-accent-foreground active:bg-pressed focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring data-inset:pl-8 data-disabled:pointer-events-none data-disabled:text-muted-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";
/** A link or button as a row of a native menu; Radix moves the focus with the pointer, here the pointer has its own rule. */
export const NATIVE_ROW = `${MENU_ROW} w-full px-2 text-left font-normal text-foreground no-underline hover:bg-accent aria-disabled:text-muted-foreground [&_svg:not([class*='text-'])]:text-primary`;
export const NATIVE_ROW_DANGER = `${MENU_ROW} w-full px-2 text-left font-normal text-destructive no-underline hover:bg-danger-soft focus:bg-danger-soft focus:text-destructive active:bg-danger-pressed`;

// The look of the search over the page (command.tsx). The console draws it on a native <dialog> (app/vendor/_lib/search.tsx).
export const COMMAND_FIELD = "border-b border-border px-3";
export const COMMAND_INPUT =
  "h-[max(2.25rem,var(--target))] w-full border-0 bg-transparent text-[length:var(--control-text)] text-foreground outline-none focus-visible:shadow-none disabled:cursor-not-allowed disabled:text-muted-foreground";
export const COMMAND_HEADING = "m-0 px-2 py-1.5 text-xs font-medium text-muted-foreground"; // of a group; cmdk draws its own, below
export const COMMAND_ROW =
  "group/command-item relative flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-[disabled=true]:pointer-events-none data-[disabled=true]:text-muted-foreground active:bg-tint-select-hover data-[selected=true]:bg-pressed data-[selected=true]:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground";
