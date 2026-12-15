"use client";
// An action's refusal in an inline role="alert" (HYG-AUDIT-96). A refusal before the database call keeps the form's n (HYG-AUDIT-95),
// so the form no longer remounts after it and React would keep one alert node for an identical refusal pressed twice: a screen reader
// may then say nothing the second time. Every useActionState answer is a new state object, so the node is keyed on that object: each
// new answer, an identical one included, inserts the alert again; a re-render with the same state (typing, a toggle, pending) keeps it.
// The count is adjusted while rendering (React's "storing information from previous renders"), never written to a ref.
// Without children it renders the error as the forms did; with children, a <div role="alert"> around them (the error and its details).
import { useState } from "react";

export function RefusalAlert({ state, className = "m-0 text-[var(--danger)] [overflow-wrap:anywhere]", children }: {
  state: { error?: string }; className?: string; children?: React.ReactNode;
}) {
  const [seen, setSeen] = useState({ state, n: 0 });
  if (seen.state !== state) setSeen({ state, n: seen.n + 1 });
  if (!state.error) return null;
  return children === undefined
    ? <p key={seen.n} role="alert" className={className}>{state.error}</p>
    : <div key={seen.n} role="alert" className={className}>{children}</div>;
}
