// The sidebar's last state on this device, kept seven days as in Volum Admin. A cookie, not localStorage: the server reads it (data.ts), so the
// first paint already has the right width.
export const SIDEBAR_COOKIE = "sidebar_state";

export const sidebarCookie = (open: boolean) => `${SIDEBAR_COOKIE}=${open}; path=/; max-age=${60 * 60 * 24 * 7}; samesite=lax`;

export const sidebarOpen = (value: string | undefined): boolean | undefined => (value === "true" ? true : value === "false" ? false : undefined);

// "Rina Oktaviani (FO/Kasir Kemang)" beside "Sebagai FO/Kasir": the bracket says the role again, so it is not drawn. Any other bracket stays.
export function splitName(name: string, roleLabel: string): [shown: string, rest: string] {
  const at = name.toLocaleLowerCase("id").lastIndexOf(` (${roleLabel.toLocaleLowerCase("id")}`);
  return at > 0 && name.endsWith(")") ? [name.slice(0, at), name.slice(at)] : [name, ""];
}
