// Next keeps a server action that found no network and sends it by itself when the network is back (experimental.useOffline). A password that
// opens a locked screen must not wait like that: whoever pressed may have left the desk by then. So the forms of the lock ask this first.
/** Whether the app answers now. Any answer counts, also a refusal. */
export const online = (): Promise<boolean> => fetch("/api/health", { cache: "no-store", signal: AbortSignal.timeout(10_000) }).then(() => true, () => false);

export const OFFLINE = "Koneksi terputus. Coba Lagi.";
