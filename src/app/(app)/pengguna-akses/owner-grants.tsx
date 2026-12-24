"use client";
// Pengguna & Akses ▸ Menunggu jawaban (N07; DEC-031 D7): people asked to become Owner who have not answered yet, with Batalkan. Owner only.
import { useActionState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormSection } from "../../../components/templates/form-page";
import { WorkRow } from "../../../components/templates/rows";
import { RowList } from "../../../components/templates/templates";
import { FormNotice } from "../../../components/ui/form-notice";
import type { RenderedContext } from "../../../modules/org/context/context";
import { type OwnerGrantState, withdrawOwnerGrantAction } from "../../../modules/org/roles/actions";
import { ConfirmSubmit } from "../kasir/confirm";

export type WaitingGrant = { requestId: string; name: string; asked: string; until: string };

// One form for the list: the answer stays after the withdrawn row is gone.
export function OwnerGrants({ grants, ctx }: { grants: WaitingGrant[]; ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<OwnerGrantState, FormData>(withdrawOwnerGrantAction, {});
  if (grants.length === 0 && !state.ok && !state.error) return null;
  return (
    <FormSection stacked title="Menunggu jawaban" description="Orang yang diminta menjadi Owner dan belum menjawab. Mereka menjawabnya di Saya, Ganti Peran.">
      <FormNotice answer={state} />
      {grants.length > 0 && (
        <RowList label="Permintaan menjadi Owner yang menunggu jawaban">
          {grants.map((g) => (
            <WorkRow key={g.requestId} person name={g.name} detail={`Diminta menjadi Owner ${g.asked}. Berlaku sampai ${g.until}.`}
              next={
                <form action={action}>
                  <ContextFields ctx={ctx} />
                  <input type="hidden" name="id" value={g.requestId} />
                  <ConfirmSubmit label="Batalkan" ariaLabel={`Batalkan permintaan Owner untuk ${g.name}`} variant="outline" pending={pending}
                    ask={`Batalkan permintaan agar ${g.name} menjadi Owner?`} />
                </form>
              } />
          ))}
        </RowList>
      )}
    </FormSection>
  );
}
