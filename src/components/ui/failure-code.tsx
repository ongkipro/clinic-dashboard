// The code of a failed page ("Kode 2841937465"), which staff can read out on the phone: the server's log has it beside the clinic
// (src/instrumentation.ts). Next gives it to errors of the server only; one that arose in the browser shows nothing. No import: the root error
// page carries it to every page.
export function FailureCode({ error }: { error?: unknown }) {
  const digest = (error as { digest?: unknown } | null | undefined)?.digest;
  if (typeof digest !== "string" || !/^[A-Za-z0-9@_-]{1,40}$/.test(digest)) return null;
  return <p className="m-0 text-xs text-muted-foreground">Kode <span className="tabular-nums select-all">{digest}</span>. Sebutkan bila Anda meminta bantuan.</p>;
}
