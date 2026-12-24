"use client";
// The three levels of a clinical complaint with the signs that belong to them, and what to do at once when it is MERAH (rulebook 113). The choice is never
// filled in. The texts are PROVISIONAL until the responsible doctor confirms them.
import { Siren } from "lucide-react";
import { useState } from "react";
import { FormRow } from "../../../components/templates/form-page";
import { Alert, AlertDescription, AlertTitle } from "../../../components/ui/alert";
import { StatusBadge } from "../../../components/ui/status-badge";
import { CHOICE, CHOICES, DOT } from "./choice";
import { EMERGENCY, TRIAGE, TRIAGE_SIGNS, triageHint, type TriageTargets } from "./labels";

export function Emergency() {
  return (
    <Alert variant="destructive" data-testid="darurat">
      <Siren aria-hidden="true" />
      <AlertTitle>Tanda bahaya, bertindak sekarang</AlertTitle>
      <AlertDescription>
        <ul className="m-0 grid gap-1 pl-4">{EMERGENCY.map((x) => <li key={x}>{x}</li>)}</ul>
      </AlertDescription>
    </Alert>
  );
}

export function TriageChoices({ first, targets, onPick }: { first: string; targets: TriageTargets | null; onPick?: (t: string) => void }) {
  const [picked, setPicked] = useState(first);
  return (
    <>
      <FormRow label="Triase" help="Pilih seberapa mendesak keluhannya. Bila ragu, pilih yang lebih mendesak.">
        <fieldset className={CHOICES}>
          <legend className="sr-only">Triase</legend>
          {(["merah", "kuning", "hijau"] as const).map((t) => (
            <label key={t} className={CHOICE}>
              <input type="radio" name="triage" value={t} required defaultChecked={first === t} onChange={() => { setPicked(t); onPick?.(t); }} className={DOT} />
              <span className="grid min-w-0 justify-items-start gap-1">
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"><StatusBadge tone={TRIAGE[t].tone}>{TRIAGE[t].label}</StatusBadge>{targets && <span>{triageHint(t, targets)}</span>}</span>
                <span className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{TRIAGE_SIGNS[t]}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </FormRow>
      {picked === "merah" && <Emergency />}
    </>
  );
}
