// One A4 document of the clinic: heading, title, content (a table), reason, signature lines, printed by and at (GAPS N00). While it is on a page,
// only it is printed (print.css); on screen it is a sheet of paper. A page that prints patient data writes that to the audit log itself.
import type { ReactNode } from "react";
import "./print.css";

export type PrintDocumentProps = {
  clinic: string;
  branch: string;
  address?: string | null;
  // A clinic registered for VAT: the name above is the PT, and this is its address and NPWP as registered; the branch follows.
  registered?: { npwp: string | null; address: string | null } | null;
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

export function PrintDocument({ clinic, registered, branch, address, title, children, reason, signatures = [], printedBy, printedAt }: PrintDocumentProps) {
  return (
    <article data-print="a4" aria-label={title}>
      <header>
        <p data-part="clinic">{clinic}</p>
        {registered?.address && <p>{registered.address}</p>}
        {registered?.npwp && <p>{`NPWP ${registered.npwp}`}</p>}
        <p>{branch}</p>
        {address && <p>{address}</p>}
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
      <footer>{`Dicetak oleh ${printedBy} pada ${printedAt}`}</footer>
    </article>
  );
}
