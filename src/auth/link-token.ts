// HYG-AUDIT-69: one-time link tokens (staff and first-Owner invitation, Tim Vendor invitation, IAM-15 recovery) travel in the URL
// fragment (`/undangan#<token>`), which a browser never sends to any server, so no proxy access log, Referer or server log line
// carries them. A client component reads the fragment, clears it at once (src/auth/link-token-client.tsx) and posts the token in a
// request body. Shared by server and client code (no "use client" here).
export const LINK_TOKEN = /^[A-Za-z0-9_-]{20,64}$/;

// How long an opened link's token may stay in the tab's sessionStorage (reload, the G-30 sign-in detour) when the person walks
// away without finishing: 15 minutes, then it is dropped on the next read. A submit, a used / expired / cancelled answer or the
// tab closing drops it sooner. The G-30 return flag lives exactly as long.
export const LINK_KEEP_SECONDS = 900;

// G-30 return to the invitation after sign-in, by flag only (the token stays in the tab's sessionStorage): set by the invitation
// page before it opens /masuk, honoured by /masuk/dipulihkan (the end of every clinic sign-in step), cleared by the invitation page.
export const INVITE_RETURN_COOKIE = "clinic_undangan";
