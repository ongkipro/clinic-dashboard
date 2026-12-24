// Rank 13 (0200): seed for tests/ui/permintaan-saya.spec.ts (synthetic, pnpm ui:run, not in pnpm test). One clinic, Cabang Kemang: the FO
// "Rina Kasir" has a refund the Owner approved, a refund the Owner refused with a reason and one still waiting; "Dina Kasir" has none.
// Rina also reported two complaints, one past its target (Keluhan ?lewat=1). Decisions go through decideApproval, so the notifications are the ones the database raised. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { decideApproval, requestApproval } from "../../../src/modules/approvals/approvals";
import { flagComplaint } from "../../../src/modules/clinical/complaints/complaints";
import { startSeed } from "./_clinic";

it("seeds the permintaan saya browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  try {
    const t = await s.clinic("PT Klinik Permintaan Sintetis");
    const b1 = await s.branch(t, "KMG", "Cabang Kemang");
    const owner = await s.person(t, "owner.minta@klinik-sintetis.test", "Ibu Ratna", ["owner"]);
    const fo = await s.person(t, "kasir.minta@klinik-sintetis.test", "Rina Kasir", ["fo_cashier"], [b1]);
    const none = await s.person(t, "kasir2.minta@klinik-sintetis.test", "Dina Kasir", ["fo_cashier"], [b1]);
    const ask = (reason: string, amountRupiah: number) =>
      s.as(fo, (db) => requestApproval(db, { type: "refund_exception", subjectKind: "refund", subjectId: crypto.randomUUID(), reason, amountRupiah }));
    const approved = await ask("Pasien pindah kota dan meminta tunai", 1_250_000);
    const declined = await ask("Pasien membatalkan paket", 3_400_000);
    const waiting = await ask("Pembayaran tercatat dua kali", 750_000);
    await s.as(owner, (db) => decideApproval(db, approved, true));
    await s.as(owner, (db) => decideApproval(db, declined, false, "Bukti pembatalan belum ada, lampirkan formulir yang ditandatangani pasien"));
    const report = async (name: string) => {
      const x = crypto.randomUUID().replace(/-/g, "");
      const patientId = (await s.h.admin.query(
        `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
         values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $3, '1990-01-01', 'female', 'nik', $4, $5, 'islam', 'Karyawan', 's1', 'kawin', $2, $6, 'fo_cashier') returning id`,
        [t, b1, name, `v1.1.${x}.${x}.${x}`, (x + x).slice(0, 43), fo.staffId])).rows[0].id as string;
      return (await s.as(fo, (db) => flagComplaint(db, crypto.randomUUID(), { patientId, kind: "layanan", source: "staff_flag", summary: "Menunggu lama", category: "waktu_tunggu" } as never))).taskId;
    };
    const late = await report("Pasien Terlambat");
    await report("Pasien Tepat Waktu");
    await s.h.admin.query(`update complaint_tasks set due_at = created_at + interval '1 millisecond' where id = $1`, [late]);
    writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({ email: fo.email, emptyEmail: none.email, approved, declined, waiting,
      authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
  } finally {
    await s.close();
  }
});
