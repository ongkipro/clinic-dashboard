// `pnpm events:retry` (MW-3): puts event receipts that failed too often back in the queue of their consumer, after the cause is repaired. Run in the
// server terminal with DATABASE_URL set to the migration (owner) role:
//
//   pnpm events:retry ledger.posting                                       lists what is stuck (ids, event type, clinic id, day), changes nothing
//   pnpm events:retry ledger.posting <receipt id>... --operator "Rani Pemilik Platform" --reason "Aturan jurnal diperbaiki di rilis 1.4"
//
// event_receipts_retry (0463) refuses the whole list when one receipt is done, still being tried or of another consumer, and records every receipt with
// the person, the OS user, the database role and the reason in ops_receipt_retries. The worker takes them on its next round; a posting that was already
// made is not made again (posting key). Like migrate.ts, Node runs this file with type stripping (no build).
import { userInfo } from "node:os";
import { parseArgs } from "node:util";
import pg from "pg";
import { resolveDatabaseUrl } from "./migrate.ts";

const LIST = `select r.id, e.type, e.occurred_at::date::text as day, r.tenant_id, r.attempts from event_receipts r join event_consumers c on c.name = r.consumer
  join domain_events e on e.tenant_id = r.tenant_id and e.id = r.event_id where r.consumer = $1 and r.done_at is null and r.attempts >= c.max_attempts order by r.event_id limit 500`;

if (import.meta.main) {
  const { values, positionals: [consumer, ...ids] } = parseArgs({ options: { operator: { type: "string" }, reason: { type: "string" } }, allowPositionals: true, strict: true });
  if (!consumer || (ids.length && (!values.operator || !values.reason))) {
    console.error('Pakai: pnpm events:retry <consumer> [<id penerimaan>... --operator "<nama Anda>" --reason "<alasan 10-500 karakter>"]');
    process.exit(2);
  }
  const db = new pg.Client({ connectionString: resolveDatabaseUrl(process.env) });
  try {
    await db.connect();
    if (!ids.length) {
      const { rows } = await db.query(LIST, [consumer]);
      console.log(rows.length ? rows.map((r) => `${r.id}  ${r.type}  ${r.day}  klinik ${r.tenant_id}  ${r.attempts}x`).join("\n") : "Tidak ada yang berhenti.");
    } else {
      const n = (await db.query(`select event_receipts_retry($1, $2::uuid[], $3, $4, $5) as n`, [consumer, ids, values.operator, userInfo().username, values.reason])).rows[0].n;
      console.log(`${n} dikembalikan ke antrean. Worker mengambilnya pada putaran berikut.`);
    }
  } catch (e) {
    const { code, message = "" } = e as { code?: string; message?: string };
    console.error(code === "42501" ? "Ditolak: jalankan dengan DATABASE_URL peran migrasi (owner) di terminal server."
      : /not_stuck/.test(message) ? "Ditolak, tidak ada yang diubah: salah satu id sudah selesai, masih dicoba, atau milik consumer lain. Lihat daftarnya lagi."
        : code === "22023" || code === "22P02" || code === "23514" ? "Isian tidak valid: consumer, id, nama operator 2-80 karakter, alasan 10-500 karakter."
          : "Gagal. Periksa DATABASE_URL dan log server.");
    process.exitCode = 1;
  } finally {
    await db.end();
  }
}
