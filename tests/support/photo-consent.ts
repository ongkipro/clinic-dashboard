// HYG-AUDIT-43 round 2 (0164): media_add refuses a photo without the patient's active clinical_photo consent. Test fixtures that add
// photos record that consent first, directly as the database owner (synthetic; the consent ledger itself is tested in tests/patients).
// One text per tenant (created on first use), one active grant per patient (idempotent: consents_one_active).
import type pg from "pg";

export async function grantPhotoConsent(admin: pg.ClientBase | pg.Pool, tenantId: string, patientId: string): Promise<void> {
  await admin.query(
    `with s as (select id from staff where tenant_id = $1 order by id limit 1),
          t as (insert into consent_texts (tenant_id, purpose, version, body, effective_from, created_at, created_by, created_as)
                select $1, 'clinical_photo', 1, 'Persetujuan foto klinis (teks sintetis).', now(), now(), s.id, 'owner' from s
                 where not exists (select 1 from consent_texts where tenant_id = $1 and purpose = 'clinical_photo')
                returning id),
          tx as (select id from t union all select id from consent_texts where tenant_id = $1 and purpose = 'clinical_photo' order by id limit 1)
     insert into consents (tenant_id, patient_id, purpose, consent_text_id, granted_by, granted_as, grant_channel)
     select $1, $2, 'clinical_photo', tx.id, s.id, 'doctor', 'in_person' from tx, s
      where not exists (select 1 from consents c where c.tenant_id = $1 and c.patient_id = $2 and c.purpose = 'clinical_photo' and c.withdrawn_at is null)`,
    [tenantId, patientId],
  );
}
