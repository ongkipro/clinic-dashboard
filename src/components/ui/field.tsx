// One form field (system review L-UX4-D §3.1): label, the control, its error and its help. The control gets the field's id and
// aria-describedby (error first, then help); with an error it is aria-invalid. The error comes from the action's answer
// (`fields[name]`, FormNotice); the server stays the judge. Replaces the forms' local Field / F helpers; FieldGroup replaces their
// Group helpers (a titled fieldset). One column; the caller's grid decides two columns.
import { useId } from "react";
import { cn } from "cn";
import { FIELD_HINT, FIELD_LABEL } from "./form-styles";

export type FieldControl = { id: string; "aria-describedby"?: string; "aria-invalid"?: true };

/** The props Field gives its control: describedby lists the error before the help. */
export function fieldControl(id: string, error?: string, help?: React.ReactNode): FieldControl {
  const by = [error && `${id}-e`, help && `${id}-h`].filter(Boolean).join(" ") || undefined;
  return error ? { id, "aria-describedby": by, "aria-invalid": true } : { id, "aria-describedby": by };
}

export function Field({ label, help, error, optional, className, children }: {
  label: React.ReactNode; help?: React.ReactNode; error?: string; optional?: boolean; className?: string;
  children: (control: FieldControl) => React.ReactNode;
}) {
  const id = useId();
  return (
    <div data-slot="field" className={cn("grid min-w-0 content-start gap-1.5", className)}>
      <label htmlFor={id} className={FIELD_LABEL}>{label}{optional && " (opsional)"}</label>
      {children(fieldControl(id, error, help))}
      {error && <p id={`${id}-e`} className="m-0 text-xs font-medium text-destructive [overflow-wrap:anywhere]">{error}</p>}
      {help && <p id={`${id}-h`} className={FIELD_HINT}>{help}</p>}
    </div>
  );
}

export function FieldGroup({ title, note, className, children }: { title: string; note?: string; className?: string; children: React.ReactNode }) {
  return (
    <fieldset className={cn("grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs", className)}>
      <legend className="float-left mb-1 w-full text-base font-semibold text-foreground">{title}</legend>
      {note && <p className={FIELD_HINT}>{note}</p>}
      {children}
    </fieldset>
  );
}
