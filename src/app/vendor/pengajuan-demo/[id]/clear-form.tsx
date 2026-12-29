"use client";
// Hapus Data Pemohon (ACCESS-14, 0228): the applicant asked for it. Two steps, as every irreversible action (_lib/confirm-button.tsx). The database
// checks the role, the step-up and the state shown here, and logs it.
import { useState } from "react";
import { FormSection } from "../../../../components/templates/form-page";
import { Notice } from "../../../../components/ui/notice";
import { type DemoState, KEEP_MONTHS } from "../../../../modules/vendor/demo/labels";
import { ConfirmButton } from "../../_lib/confirm-button";
import { post } from "../../_lib/post";

export function ClearForm({ id, state }: { id: string; state: DemoState }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <FormSection
      id="pengajuan-hapus"
      title="Hapus data pemohon"
      description={`Untuk pemohon yang meminta datanya dihapus. Kabari dulu orangnya. Selain itu, data disimpan ${KEEP_MONTHS} bulan.`}
      stacked
    >
      {error && <Notice tone="danger">{error}</Notice>}
      <div>
        <ConfirmButton
          label="Hapus Data Pemohon"
          question="Nama, klinik, nomor, email, dan semua catatan dihapus. Ini tidak dapat dibatalkan."
          busy={busy}
          onConfirm={async () => {
            setBusy(true);
            setError(undefined);
            const r = await post("demo-application-clear", { id, expected: state });
            setBusy(false);
            if (!r.ok) return setError(r.message);
            window.location.reload();
          }}
        />
      </div>
    </FormSection>
  );
}
