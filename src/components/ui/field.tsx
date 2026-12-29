// One form field (system review L-UX4-D §3.1): label, the control, its error and its help. The control gets the field's id and
// aria-describedby (error first, then help); with an error it is aria-invalid. The error comes from the action's answer
// (`fields[name]`, FormNotice); the server stays the judge. Replaces the forms' local Field / F helpers; FieldGroup replaces their
// Group helpers (a titled fieldset). An error takes the line its help had (a help that is a sentence is then only read aloud), so a refusal
// moves nothing below such a field; a help that is more than words, such as a sum, stays. One column; the caller's grid decides two columns.
// `id`: only for a field that a link, a script or a test reaches by name; such a field keeps room for the top bar when the page scrolls to it.
import { useId } from "react";
import { cn } from "cn";
import { TriangleAlert } from "lucide-react";
import { FIELD_ERROR, FIELD_HINT, FIELD_LABEL } from "./form-styles";

export type FieldControl = { id: string; "aria-describedby"?: string; "aria-invalid"?: true };

/** The props Field gives its control: describedby lists the error before the help. */
export function fieldControl(id: string, error?: string, help?: React.ReactNode): FieldControl {
  const by = [error && `${id}-e`, help && `${id}-h`].filter(Boolean).join(" ") || undefined;
  return error ? { id, "aria-describedby": by, "aria-invalid": true } : { id, "aria-describedby": by };
}

export function Field({ id: own, label, help, error, optional, className, children }: {
  id?: string; label: React.ReactNode; help?: React.ReactNode; error?: string; optional?: boolean; className?: string;
  children: (control: FieldControl) => React.ReactNode;
}) {
  const auto = useId();
  const id = own ?? auto;
  return (
    <div data-slot="field" className={cn("grid min-w-0 content-start gap-2", own && "scroll-mt-20 max-[699.98px]:scroll-mb-24", className)}>
      <label htmlFor={id} className={cn(FIELD_LABEL, error && "text-destructive")}>{label}{optional && " (opsional)"}</label>
      {children(fieldControl(id, error, help))}
      {error && <p id={`${id}-e`} className={FIELD_ERROR}><TriangleAlert aria-hidden="true" className="absolute top-px left-0 size-3.5" />{error}</p>}
      {help && <p id={`${id}-h`} className={error && typeof help === "string" ? "sr-only" : FIELD_HINT}>{help}</p>}
    </div>
  );
}

export function FieldGroup({ title, note, className, children }: { title: string; note?: string; className?: string; children: React.ReactNode }) {
  return (
    <fieldset className={cn("grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 min-[700px]:p-6", className)}>
      <legend className="float-left mb-1 w-full text-base font-semibold text-foreground">{title}</legend>
      {note && <p className={FIELD_HINT}>{note}</p>}
      {children}
    </fieldset>
  );
}
