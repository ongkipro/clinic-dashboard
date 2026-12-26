// A flag, never a token or a name: this browser has just accepted an invitation, so the start of the app shows Mulai di Sini once.
// It survives the authenticator steps and ends after an hour or when the page was shown.
export const FIRST_MINUTE_COOKIE = "clinic_mulai";
export function firstMinute(on: boolean): void {
  const secure = location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${FIRST_MINUTE_COOKIE}=${on ? "1; max-age=3600" : "; max-age=0"}; path=/; samesite=strict${secure}`;
}
