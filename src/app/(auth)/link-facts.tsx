// What a one-time link is about, read before a password is made: who invites, for what, until when. Shown to the holder of an open link only.
export function LinkFacts({ label, facts }: { label: string; facts: readonly (readonly [string, string | false | null | undefined])[] }) {
  return (
    <dl aria-label={label} className="m-0 grid gap-2 rounded-xl border border-border bg-muted/40 p-4 text-sm">
      {facts.map(([k, v]) => v && (
        <div key={k} className="flex min-w-0 flex-wrap gap-x-3">
          <dt className="w-[7.5rem] max-w-full shrink-0 text-muted-foreground">{k}</dt>
          <dd className="m-0 min-w-[min(100%,8rem)] flex-1 font-medium [overflow-wrap:anywhere]">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
