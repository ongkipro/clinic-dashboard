"use client";
// One choice list for Ganti Cabang / Ganti Peran / Ganti Klinik (PR-84): each option is
// one row of at least 44 px submitting the switch action; the current one is marked.
import { ContextFields } from "../../../components/context-fields";
import type { RenderedContext } from "../../../modules/org/context/context";
import { Check } from "lucide-react";
import { useActionState } from "react";
import { lastPage } from "../../../components/shell/last-page";
import { type SwitchState, switchAction } from "../../../modules/org/context/actions";

export type SwitchOption = { value: string; label: string; detail?: string; current: boolean };

export function SwitchForm({ kind, label, options, ctx, first }: { kind: "clinic" | "role" | "branch"; label: string; options: SwitchOption[]; ctx: RenderedContext; first?: boolean }) {
  const [state, action, pending] = useActionState<SwitchState, FormData>(switchAction, {});
  // A page without a branch sends people here: after the choice they are back on it. The server checks the address (switch-target.ts).
  return (
    <form action={(f) => { if (first) f.set("mulai", "1"); if (first || kind === "branch") f.set("from", lastPage() || (first ? "/" : "/saya")); action(f); }} aria-label={label} className="grid gap-3">
      <input type="hidden" name="kind" value={kind} />
      <ContextFields ctx={ctx} />
      <ul className="m-0 grid min-w-0 list-none divide-y divide-border overflow-hidden rounded-[var(--radius-group)] border border-border bg-card p-0">
        {options.map((o) => (
          <li key={o.value} className="grid min-w-0">
            <button
              type="submit"
              name="value"
              value={o.value}
              disabled={pending || o.current}
              aria-current={o.current ? "true" : undefined}
              className="flex min-h-[var(--target)] w-full items-center gap-3 border-0 bg-transparent px-4 py-3 text-left text-sm text-foreground transition-colors hover:bg-accent active:bg-pressed active:duration-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:bg-transparent"
            >
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className={o.current ? "font-semibold [overflow-wrap:anywhere]" : "[overflow-wrap:anywhere]"}>{o.label}</span>
                {o.detail && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{o.detail}</span>}
              </span>
              {o.current && (
                <>
                  <Check aria-hidden="true" className="size-4 shrink-0 text-primary" />
                  <span className="sr-only">(aktif)</span>
                </>
              )}
            </button>
          </li>
        ))}
      </ul>
      {state.error && (
        <p role="alert" className="m-0 text-sm font-medium text-destructive">
          {state.error}
        </p>
      )}
    </form>
  );
}
