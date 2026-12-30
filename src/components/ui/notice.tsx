// A message in a coloured panel with its sign: what was refused, what was done, what holds now. For an answer that a page or a fetch already has as
// text (the console); the answer of a form action is FormNotice, which also counts repeats and moves the focus. No state: server and client alike.
import { cn } from "cn";
import { CheckCircle2, Info, OctagonAlert, ShieldAlert, TriangleAlert } from "lucide-react";
import { NOTICE_DONE, NOTICE_NOTE, NOTICE_REFUSED, NOTICE_SAFETY, NOTICE_WARNING } from "./form-styles";

export const NOTICE_WORD = {
  safety: "Keselamatan pasien",
  todo: "Perlu ditindak",
  note: "Perlu diketahui",
} as const;

const LOOK = {
  danger: [NOTICE_REFUSED, OctagonAlert],
  success: [NOTICE_DONE, CheckCircle2],
  warning: [NOTICE_WARNING, ShieldAlert],
  safety: [NOTICE_SAFETY, TriangleAlert],
  todo: [NOTICE_WARNING, ShieldAlert],
  note: [NOTICE_NOTE, Info],
} as const;

export type NoticeTone = keyof typeof LOOK;

export type NoticeProps = {
  tone: NoticeTone;
  action?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
  role?: React.AriaRole;
  id?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  onFocus?: React.FocusEventHandler<HTMLDivElement>;
  onBlur?: React.FocusEventHandler<HTMLDivElement>;
} & { [data: `data-${string}`]: string | undefined };

/** A refusal is announced at once (alert), status tones when there is time (status), and safety/todo/note carry role="note" by default. */
export function Notice({ tone, action, className, children, role, ...rest }: NoticeProps) {
  const [look, Icon] = LOOK[tone];
  const word = tone in NOTICE_WORD ? NOTICE_WORD[tone as keyof typeof NOTICE_WORD] : null;
  const defaultRole = tone === "danger" ? "alert" : word ? "note" : "status";
  return (
    <div role={role ?? defaultRole} data-slot="notice" data-tone={tone} className={cn(look, action && "flex-wrap items-center", className)} {...rest}>
      <Icon
        role={word ? "img" : undefined}
        aria-label={word ?? undefined}
        aria-hidden={word ? undefined : "true"}
        className={cn("size-4 shrink-0", !action && "mt-0.5", (tone === "safety" || tone === "note") && "text-warning")}
      />
      <div className={cn("min-w-0 [overflow-wrap:anywhere]", word && "flex-1", action && "flex-[1_1_14rem]")}>{children}</div>
      {action}
    </div>
  );
}
