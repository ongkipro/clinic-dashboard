"use client";
// An action's refusal in an inline role="alert" (HYG-AUDIT-96). A refusal before the database call keeps the form's n (HYG-AUDIT-95),
// so the form no longer remounts after it and React would keep one alert node for an identical refusal pressed twice: a screen reader
// may then say nothing the second time. Every useActionState answer is a new state object, so the node is keyed on that object: each
// new answer, an identical one included, inserts the alert again; a re-render with the same state (typing, a toggle, pending) keeps it.
// The count is adjusted while rendering (React's "storing information from previous renders"), never written to a ref.
// It looks like the refusal of FormNotice: a red line alone is read as a hint. With children, they (the error and its details) stand in the box.
// FormNotice (form-notice.tsx) keys its panels with the same count.
import { OctagonAlert } from "lucide-react";
import { useState } from "react";
import { cn } from "cn";
import { NOTICE_REFUSED } from "./form-styles";

/** The number of answers seen: it moves on with every new state object (an identical answer included), never on a re-render. */
export function useAnswerCount(state: object): number {
  const [seen, setSeen] = useState({ state, n: 0 });
  if (seen.state !== state) setSeen({ state, n: seen.n + 1 });
  return seen.n;
}

export function RefusalAlert({ state, className, children }: {
  state: { error?: string }; className?: string; children?: React.ReactNode;
}) {
  const n = useAnswerCount(state);
  if (!state.error) return null;
  const Tag = children === undefined ? "span" : "div"; // no <div> in a <p>
  const Box = children === undefined ? "p" : "div";
  return (
    <Box key={n} role="alert" className={cn(NOTICE_REFUSED, className)}>
      <OctagonAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <Tag className="min-w-0 [overflow-wrap:anywhere]">{children ?? state.error}</Tag>
    </Box>
  );
}
