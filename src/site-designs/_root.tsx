// The one wrapper of a public clinic page: the mood's tokens (styles/site.css), the clinic's colour, and room for the phone's fixed bar. The route puts
// it around the design, so no design can leave it out. `after` is the route's own (the measuring consent); --tint-ink and the pale fills follow --tint
// through tokens.css, which looks for an inline --tint.
import "../styles/site.css";
import { cn } from "cn";
import type { CSSProperties, ReactNode } from "react";
import type { Mood } from "./_contract";
import { FOOT } from "./_parts/style";

export function SiteRoot({ mood, accent, bar, after, children }: { mood: Mood; accent: string; bar: boolean; after?: ReactNode; children: ReactNode }) {
  return (
    <div data-mood={mood} style={{ "--tint": accent } as CSSProperties}
      className={cn("group/site flex min-h-dvh flex-col text-[var(--label)] antialiased", FOOT, bar && "pb-[calc(env(safe-area-inset-bottom)+5rem)] min-[700px]:pb-0")}>
      {children}
      {after}
    </div>
  );
}
