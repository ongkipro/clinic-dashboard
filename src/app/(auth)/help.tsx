// "Tidak bisa masuk?" (ACCOUNT-FLOWS 3): static text, no form and no question about an address, so it tells nobody whether an account
// exists. Nobody recovers an account alone; each case names the person who helps and what they open. No message is sent from here.
import { ChevronDown } from "lucide-react";
import s from "./auth.module.css";

export type HelpCase = { id: string; ask: string; answer: React.ReactNode };

export function HelpCases({ cases }: { cases: readonly HelpCase[] }) {
  return (
    <div className={s.cases}>
      {cases.map((c, i) => (
        <details key={c.id} id={c.id} open={i === 0} className={s.case}>
          <summary>
            <span>{c.ask}</span>
            <ChevronDown aria-hidden="true" />
          </summary>
          <div className={s.answer}>{c.answer}</div>
        </details>
      ))}
    </div>
  );
}
