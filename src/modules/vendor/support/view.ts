// What a running support session shows (VW-5, PR-53, PR-60, TEN-17): settings, catalog and the state of the connections, read only, for the kinds of data the
// session was approved for. Every statement runs inside withSupportSession: row security admits only the clinic and the tables of that session, each row
// read is recorded, and a name from another table stays empty when that table was not approved. Nothing here can write.
import type pg from "pg";
import type { ConsoleCall } from "../tenants/tenants";
import { SupportBindError, withSupportSession } from "./support";

export type Cell = string | number | boolean | null;
type View = { sql: string; columns: [string, string][] };
export const LIMIT = 200;

// Names of a branch or an item beside its row; without that kind of data in the session the end of its id tells two rows apart.
const BRANCH = `coalesce(b.name, 'Cabang ' || right(x.branch_id::text, 4))`;
const ITEM = (col: string) => `coalesce(i.code, 'Kode ' || right(${col}::text, 4))`;
const J_BRANCH = `left join branches b on b.id = x.branch_id`;
const at = (col: string) => `to_char(${col} at time zone 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI')`;

const VIEWS: Record<string, View> = {
  branches: { columns: [["nama", "Cabang"], ["kode", "Kode"], ["zona", "Zona waktu"], ["alamat", "Alamat"], ["dari", "Tampil di situs sejak"], ["sampai", "Sampai"]],
    sql: `select name as nama, code as kode, timezone as zona, address as alamat, ${at("publish_from")} as dari, ${at("publish_until")} as sampai from branches x order by name, id` },
  branch_hours: { columns: [["cabang", "Cabang"], ["hari", "Hari"], ["buka", "Buka"], ["tutup", "Tutup"]],
    sql: `select ${BRANCH} as cabang, x.weekday as hari, to_char(x.opens, 'HH24:MI') as buka, to_char(x.closes, 'HH24:MI') as tutup from branch_hours x ${J_BRANCH} order by 1, x.weekday, x.opens` },
  branch_closures: { columns: [["cabang", "Cabang"], ["tanggal", "Tanggal"], ["dari", "Dari"], ["sampai", "Sampai"], ["alasan", "Alasan"]],
    sql: `select ${BRANCH} as cabang, x.closed_on::text as tanggal, to_char(x.from_time, 'HH24:MI') as dari, to_char(x.until_time, 'HH24:MI') as sampai, x.reason as alasan from branch_closures x ${J_BRANCH} order by x.closed_on desc, 1` },
  rooms: { columns: [["cabang", "Cabang"], ["nama", "Ruangan"], ["jenis", "Jenis"], ["aktif", "Aktif"]],
    sql: `select ${BRANCH} as cabang, x.name as nama, x.kind as jenis, x.is_active as aktif from rooms x ${J_BRANCH} order by 1, x.name` },
  setting_versions: { columns: [["kunci", "Pengaturan"], ["cabang", "Cabang"], ["nilai", "Nilai"], ["mulai", "Berlaku sejak (WIB)"]],
    sql: `select x.key as kunci, case when x.branch_id is null then 'Semua cabang' else ${BRANCH} end as cabang, x.value::text as nilai, ${at("x.effective_from")} as mulai
            from setting_versions x ${J_BRANCH} where x.state = 'active' order by x.key, 2, x.effective_from desc` },
  catalog_items: { columns: [["kode", "Kode"], ["jenis", "Jenis"], ["dibuat", "Dibuat (WIB)"]], sql: `select code as kode, kind as jenis, ${at("created_at")} as dibuat from catalog_items x order by code, id` },
  catalog_versions: { columns: [["kode", "Kode"], ["nama", "Nama"], ["versi", "Versi"], ["status", "Status"], ["harga", "Harga"], ["menit", "Lama (menit)"], ["online", "Bisa dipesan online"]],
    sql: `select ${ITEM("x.item_id")} as kode, x.name as nama, x.version as versi, x.state as status, x.normal_price::text as harga, coalesce(x.prep_min, 0) + coalesce(x.treatment_min, 0) + coalesce(x.buffer_min, 0) as menit,
                 x.online_bookable as online from catalog_versions x left join catalog_items i on i.id = x.item_id order by 2, x.version desc` },
  branch_services: { columns: [["cabang", "Cabang"], ["kode", "Kode layanan"]],
    sql: `select ${BRANCH} as cabang, ${ITEM("x.item_id")} as kode from branch_services x ${J_BRANCH} left join catalog_items i on i.id = x.item_id order by 1, 2` },
  branch_prices: { columns: [["cabang", "Cabang"], ["kode", "Kode"], ["harga", "Harga"], ["mulai", "Berlaku sejak (WIB)"], ["status", "Status"]],
    sql: `select ${BRANCH} as cabang, ${ITEM("x.item_id")} as kode, x.price::text as harga, ${at("x.effective_from")} as mulai, x.state as status from branch_prices x ${J_BRANCH} left join catalog_items i on i.id = x.item_id order by 1, 2, x.effective_from desc` },
  package_contents: { columns: [["paket", "Paket"], ["kode", "Kode layanan"], ["jumlah", "Jumlah sesi"]],
    sql: `select 'Paket ' || right(x.package_version_id::text, 4) as paket, ${ITEM("x.service_item_id")} as kode, x.count as jumlah from package_contents x left join catalog_items i on i.id = x.service_item_id order by 1, x.seq` },
  service_resources: { columns: [["layanan", "Versi layanan"], ["jenis", "Jenis"], ["kode", "Kode"], ["wajib", "Wajib"]],
    sql: `select 'Versi ' || right(x.version_id::text, 4) as layanan, x.kind as jenis, x.code as kode, x.required as wajib from service_resources x order by 1, 2, 3` },
  // the connections: states only; the tokens and the PIN are never granted to this login
  waba_accounts: { columns: [["status", "Status"], ["verifikasi", "Verifikasi bisnis"], ["mutu", "Kualitas"], ["batas", "Batas kontak per 24 jam"], ["langganan", "Menerima pesan"], ["pembatasan", "Pembatasan Meta"], ["sampai", "Sampai (WIB)"], ["berubah", "Terakhir berubah (WIB)"]],
    sql: `select state as status, business_verification_status as verifikasi, quality_rating as mutu, portfolio_messaging_limit as batas, app_subscribed as langganan, restriction as pembatasan,
                 case when isfinite(restricted_until) then ${at("restricted_until")} end as sampai, ${at("updated_at")} as berubah from waba_accounts x order by started_at desc` },
  wa_numbers: { columns: [["nomor", "Nomor"], ["nama", "Nama tampil"], ["cabang", "Cabang"], ["status", "Status"], ["tinjauan", "Tinjauan nama"], ["mutu", "Kualitas"]],
    sql: `select x.phone_number as nomor, x.display_name as nama, case when x.branch_id is null then 'Semua cabang' else ${BRANCH} end as cabang, x.state as status, x.display_name_status as tinjauan, x.quality_rating as mutu
            from wa_numbers x ${J_BRANCH} order by x.added_at desc` },
  wa_templates: { columns: [["nama", "Templat"], ["jenis", "Kategori"], ["status", "Status"], ["isi", "Isi"], ["berubah", "Terakhir berubah (WIB)"]],
    sql: `select name as nama, category as jenis, status, body as isi, ${at("updated_at")} as berubah from wa_templates x order by name, language` },
  payment_port_configs: { columns: [["penyedia", "Penyedia"], ["lingkungan", "Lingkungan"], ["kanal", "Metode"], ["aktif", "Aktif"], ["dibuat", "Dibuat (WIB)"]],
    sql: `select provider as penyedia, environment as lingkungan, array_to_string(channels, ', ') as kanal, active as aktif, ${at("created_at")} as dibuat from payment_port_configs x order by created_at desc` },
  payment_webhook_events: { columns: [["masuk", "Diterima (WIB)"], ["penyedia", "Penyedia"], ["pesanan", "Referensi"], ["keadaan", "Status di penyedia"], ["hasil", "Hasil di KlinikMu"], ["tanda", "Tanda tangan sah"]],
    sql: `select ${at("received_at")} as masuk, provider as penyedia, order_ref as pesanan, observed_state as keadaan, outcome as hasil, signature_ok as tanda from payment_webhook_events x order by received_at desc` },
};
const nameOf = (table: string) => table.replace(/^public\./, "");
/** Is there a page for this kind of data? The rest of an approved scope is named, so nobody takes it for empty. */
export const viewable = (table: string) => Object.hasOwn(VIEWS, nameOf(table));

export type Shown = { table: string; columns: [string, string][]; rows: Record<string, Cell>[]; more: boolean };
/** The approved kinds that have a view, each in the order it was asked for. Throws SupportBindError when the session does not run or is another person's. */
export const readApproved = (consolePool: pg.Pool, operatorPool: pg.Pool, c: ConsoleCall, sessionId: string, scope: readonly string[]): Promise<Shown[]> =>
  withSupportSession(consolePool, operatorPool, c, sessionId, async (db) => {
    const out: Shown[] = [];
    for (const table of scope.filter(viewable)) {
      const v = VIEWS[nameOf(table)];
      const rows = (await db.query<Record<string, Cell>>(`${v.sql} limit ${LIMIT + 1}`)).rows;
      out.push({ table, columns: v.columns, rows: rows.slice(0, LIMIT), more: rows.length > LIMIT });
    }
    return out;
  });
export { SupportBindError };
