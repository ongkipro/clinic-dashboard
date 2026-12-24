// The icon plate of a subject (DESIGN.md Subjects): the same colour for a menu area, the head of its page, its figures and its empty state.
// Pale at rest, solid when the control around it is pointed at, focused or pressed, or is the current place: that is CSS on the parent
// (styles/layer.css), so this stays a server component. Decoration: the name stands beside it, and it is never a status.
import { cn } from "cn";
import { type ComponentType, isValidElement, type ReactElement } from "react";
import { SUBJECT_CLASS, type Subject } from "../../styles/subject";

const ICON = { sm: "size-[70%]", md: "size-[60%]", lg: "size-[60%]", xl: "size-[56%]" } as const;

export type TileIcon = ComponentType<{ className?: string; strokeWidth?: number }>;

/** `sm` 24 px menu row, `md` 36 px figure, `lg` 44 px head of a page or sheet, `xl` 64 px empty state. Without a subject it is neutral. */
export function Tile({ icon: Icon, subject, size = "md", solid = false, className }: {
  icon: TileIcon | ReactElement; // an element where the caller has drawn it already (a list of links)
  subject?: Subject;
  size?: keyof typeof ICON;
  solid?: boolean; // the head of a page or sheet: solid without being touched
  className?: string;
}) {
  return (
    <span aria-hidden="true" data-slot="tile" data-size={size} data-solid={solid || undefined} className={cn("tile", subject ? SUBJECT_CLASS[subject] : "f0", className)}>
      {isValidElement(Icon) ? <span className={cn("grid place-items-center [&>svg]:size-full!", ICON[size])}>{Icon}</span> : <Icon className={ICON[size]} {...(size === "xl" && { strokeWidth: 1.4 })} />}
    </span>
  );
}

/** The cool pair of a person's round initials (class .person-mark), by name: always the same for one name, and it means nothing. */
export function personTone(name: string): "p1" | "p2" | "p3" {
  let sum = 0;
  for (const c of name.trim().toLowerCase()) sum = (sum * 31 + c.codePointAt(0)!) % 9973;
  return (["p1", "p2", "p3"] as const)[sum % 3];
}
