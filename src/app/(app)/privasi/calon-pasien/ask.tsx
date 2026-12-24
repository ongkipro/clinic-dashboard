"use client";
// Passing a request about personal data on to the privacy officer, from a chat or a lead (ACCESS-12, -30). The staff member does not answer it.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Disclosure } from "../../../../components/ui/disclosure";
import { Field } from "../../../../components/ui/field";
import { FormDateTimePicker } from "../../../../components/ui/form-date";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { askContactAction, type ContactFormState } from "./actions";
import { KIND } from "./labels";

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

// `askedAt`: the last message of the chat, as Jakarta wall time ("2026-12-24T09:30").
export function AskContact({ ctx, lead, conversation, askedAt }: { ctx: RenderedContext; lead?: string; conversation?: string; askedAt?: string }) {
  const [s, act] = useActionState<ContactFormState, FormData>(askContactAction, {});
  const v = s.values ?? {};
  return (
    <Disclosure summary="Permintaan tentang data pribadi">
      <form action={act} aria-label="Teruskan permintaan data" className="grid min-w-0 gap-3 pt-1">
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
        {lead && <input type="hidden" name="lead" value={lead} />}
        {conversation && <input type="hidden" name="conversation" value={conversation} />}
        <Field label="Orang ini">{(c) => (
          <FormSelect {...c} name="kind" defaultValue={v.kind ?? ""} required requiredMessage="Pilih yang diminta orang ini.">
            <option value="" disabled>Pilih</option>
            {Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </FormSelect>
        )}</Field>
        <Field label="Diminta pada (WIB)">{(c) => <FormDateTimePicker {...c} name="asked_at" defaultValue={v.asked_at ?? askedAt} required />}</Field>
        <FormNotice answer={s} />
        <SubmitButton variant="outline" pendingLabel="Meneruskan…">Teruskan ke Petugas</SubmitButton>
      </form>
    </Disclosure>
  );
}
