// One A4 document of the clinic: heading, title, content (a table), reason, signature lines, printed by and at (GAPS N00). While it is on a page,
// only it is printed (print.css); on screen it is a sheet of paper, without the "Dicetak" line: nothing is printed yet. A page that prints patient data writes that to the audit log itself.
import type { ReactNode } from "react";
import { ClinicLogo } from "../clinic-logo";
import "./print.css";

export type PrintDocumentProps = {
  clinic: string;
  // A paper for a patient: the name above is the one people know (SET-1), and this is the PT, small below it. Left out where they are the same.
  legal?: string | null;
  branch?: string | null;
  address?: string | null;
  // A clinic registered for VAT: the name above is the PT, and this is its address and NPWP as registered; the branch follows.
  registered?: { npwp: string | null; address: string | null } | null;
  ownLogo?: boolean;
  title: string;
  // The table or tables; a plain <table> is styled here.
  children: ReactNode;
  reason?: string | null;
  // One line per person who signs; without a name the line asks for it.
  signatures?: readonly { role: string; name?: string }[];
  printedBy: string;
  // As the page writes times, in the branch's zone: "23 Des 2026 10.00 WIB".
  printedAt: string;
};

export function PrintDocument({ clinic, legal, registered, branch, address, ownLogo = true, title, children, reason, signatures = [], printedBy, printedAt }: PrintDocumentProps) {
  return (
    <article data-print="a4" aria-label={title}>
      <header>
        {ownLogo && <ClinicLogo />}
        <div>
          <p data-part="clinic">{clinic}</p>
          {legal && legal !== clinic && <p>{legal}</p>}
          {registered?.address && <p>{registered.address}</p>}
          {registered?.npwp && <p>{`NPWP ${registered.npwp}`}</p>}
          {branch && <p>{branch}</p>}
          {address && <p>{address}</p>}
        </div>
      </header>
      <h2>{title}</h2>
      <div data-part="content">{children}</div>
      {reason && <p data-part="reason"><strong>Alasan: </strong>{reason}</p>}
      {signatures.length > 0 && (
        <div data-part="signatures">
          {signatures.map((s, i) => (
            <div key={i}>
              <p>{s.role}</p>
              <p data-part="line">{s.name || "Nama dan tanda tangan"}</p>
            </div>
          ))}
        </div>
      )}
      <footer className="hidden print:block">{`Dicetak oleh ${printedBy} pada ${printedAt}`}</footer>
    </article>
  );
}
