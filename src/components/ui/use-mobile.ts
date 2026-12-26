import * as React from "react"

const MOBILE_BREAKPOINT = 768

function subscribe(callback: () => void) {
  const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`)
  mql.addEventListener("change", callback)
  return () => mql.removeEventListener("change", callback)
}

export function useIsMobile() {
  return React.useSyncExternalStore(
    subscribe,
    () => window.innerWidth < MOBILE_BREAKPOINT,
    () => false,
  )
}

// A phone in either position: held sideways it is wider than the breakpoint but too low for a list or calendar under its field, so pickers
// stay a sheet. Read from the screen, not the window height: an on-screen keyboard makes a tablet's window low and must not swap the picker.
export function useIsPhone() {
  return React.useSyncExternalStore(
    subscribe,
    () => window.innerWidth < MOBILE_BREAKPOINT || Math.min(window.screen.width, window.screen.height) < 600,
    () => false,
  )
}
