// A message in a coloured panel with its sign: what was refused, what was done, what holds now. For an answer that a page or a fetch already has as
// text (the console); the answer of a form action is FormNotice, which also counts repeats and moves the focus. No state: server and client alike.
import { cn } from "cn";
import { CheckCircle2, OctagonAlert, ShieldAlert } from "lucide-react";
import { NOTICE_DONE, NOTICE_REFUSED, NOTICE_WARNING } from "./form-styles";

const LOOK = { danger: [NOTICE_REFUSED, OctagonAlert], success: [NOTICE_DONE, CheckCircle2], warning: [NOTICE_WARNING, ShieldAlert] } as const;

/** A refusal is announced at once (alert), the others when there is time (status). `action`: the one thing to do about it, at the right. */
export function Notice({ tone, action, className, children, ...rest }: { tone: keyof typeof LOOK; action?: React.ReactNode; className?: string; children: React.ReactNode } & { [data: `data-${string}`]: string | undefined }) {
  const [look, Icon] = LOOK[tone];
  return (
    <div role={tone === "danger" ? "alert" : "status"} data-slot="notice" data-tone={tone} className={cn(look, action && "flex-wrap items-center", className)} {...rest}>
      <Icon aria-hidden="true" className={cn("size-4 shrink-0", !action && "mt-0.5")} />
      <div className={cn("min-w-0 [overflow-wrap:anywhere]", action && "flex-[1_1_14rem]")}>{children}</div>
      {action}
    </div>
  );
}
