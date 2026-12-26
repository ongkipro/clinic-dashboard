// One question "masukkan kode autentikator" for the whole console page. A write whose second factor is older than 10 minutes was refused before it
// changed anything, so it is sent once more after the code (post.ts, the CSV of Catatan Aktivitas). Nobody signs out and loses what was typed.
let ask: (() => Promise<boolean>) | null = null;
// The sign-in session that drew the page on screen. The cookie belongs to the whole browser: when another person signs in in a second tab, it is his,
// so every write names the session of its page and the server refuses another one before it reads anything else. An id, never the token.
let page: string | null = null;
export const SESSION_HEADER = "x-console-session";

/** The dialog of the page (reverify.tsx) answers while it is mounted. */
export function onStepUp(open: () => Promise<boolean>, session: string | null = null): () => void {
  ask = open;
  page = session;
  return () => {
    if (ask === open) ask = page = null;
  };
}

/** One JSON write to the console, bound to a session. `session` is taken once, before the first sending: the second one after a code keeps it. */
export const pageSession = () => page;
export const sendJson = (action: string, body: unknown, session: string | null) =>
  fetch(`/vendor/api/console/${action}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", ...(session && { [SESSION_HEADER]: session }) },
    body: JSON.stringify(body),
  });

/** True after a right code; false when it was closed, or when no dialog is on the page. */
export const stepUp = (): Promise<boolean> => ask?.() ?? Promise.resolve(false);
export const OTHER_SESSION = "Sesi masuk di browser ini sudah berganti sejak halaman ini dibuka. Tidak ada yang disimpan. Muat ulang halaman untuk melihat akun yang sedang masuk.";
export const STEP_UP_NEEDED = "Perlu kode autentikator untuk ini. Tekan tombolnya lagi, lalu masukkan kodenya.";
