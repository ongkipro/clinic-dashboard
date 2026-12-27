// Data Penyedia, pure (0655): the words, the reading of the form and what is still missing.
import { refusedFields, wholeOf } from "../../lib/form";

export const CHANNELS = ["qris", "va", "payment_link"] as const;
export type Channel = (typeof CHANNELS)[number];
export const KEYS = ["secret_key", "webhook_secret", "private_key"] as const;
export type KeyName = (typeof KEYS)[number];
export type Fee = { bps: number; flat: number };
export type ProviderInput = {
  providerName: string; merchantId: string | null; clientKey: string | null; mode: "sandbox" | "production"; channels: Channel[]; fees: Partial<Record<Channel, Fee>>;
  bankName: string | null; accountNo: string | null; accountName: string | null; settleDays: number | null; paperState: "none" | "in_progress" | "signed"; agreementNo: string | null;
  agreementOn: string | null; note: string | null;
};
export type ProviderView = ProviderInput & { keys: Partial<Record<KeyName, string>>; version: number; updatedAt: string; updatedBy: string | null };

export const MODE_LABEL = { sandbox: "Uji coba (sandbox)", production: "Pembayaran sungguhan (production)" } as const;
export const PAPER_LABEL = { none: "Belum mulai", in_progress: "Sedang diurus", signed: "Sudah ditandatangani" } as const;
export const KEY_LABEL: Record<KeyName, string> = { secret_key: "Secret key atau server key", webhook_secret: "Kunci webhook", private_key: "Private key" };
export const KEY_HELP: Record<KeyName, string> = {
  secret_key: "Kunci untuk membuat tagihan dari server.",
  webhook_secret: "Untuk memastikan kabar pembayaran memang dari penyedia.",
  private_key: "Hanya bila penyedia memintanya. Tempel seluruh isinya, dari BEGIN sampai END.",
};

/** "0,7" → 70 hundredths of a percent; empty is 0; anything unclear or above 10% is null. */
export function bpsOf(s: string): number | null {
  const m = /^(\d{1,2})(?:[.,](\d{1,2}))?$/.exec(s.trim().replace(/\s*%$/, ""));
  if (!s.trim()) return 0;
  const n = m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : NaN;
  return n <= 1000 ? n : null;
}
export const percentText = (bps: number) => String(bps / 100).replace(".", ",");

const text = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const day = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s && s >= "2000-01-01" && s <= "2100-01-01";

export type Read = { error: string; fields: Record<string, string> } | { x: ProviderInput; keys: Partial<Record<KeyName, string | null>> };
export function readProvider(f: FormData): Read {
  const t = (k: string) => text(f, k), long = (k: string, max: number) => (t(k).length > max && `Paling banyak ${max} huruf.`)
    || ((k === "note" ? /[^\P{Cc}\t\r\n]/u : /\p{Cc}/u).test(t(k)) && "Ada tanda yang tidak bisa disimpan. Ketik ulang.");
  const channels = CHANNELS.filter((c) => f.getAll("channel").includes(c));
  const fees = Object.fromEntries(channels.map((c) => [c, { bps: bpsOf(t(`bps_${c}`)), flat: t(`flat_${c}`) ? wholeOf(t(`flat_${c}`)) : 0 }]));
  const mode = t("mode") as ProviderInput["mode"], paper = t("paper_state") as ProviderInput["paperState"], account = t("account_no").replace(/[\s.-]/g, ""), days = t("settle_days") ? wholeOf(t("settle_days")) : null;
  const keys: Partial<Record<KeyName, string | null>> = {}, wrongKey: Record<string, string | false> = {};
  for (const k of KEYS) {
    const v = t(k).replace(/\r\n/g, "\n");
    if (v) keys[k] = v;
    else if (f.get(`remove_${k}`) === "on") keys[k] = null;
    // a key is one word; a private key is a block of text in plain letters
    wrongKey[k] = Boolean(v) && !(k === "private_key" ? /^[\x20-\x7e\n]{40,8000}$/ : /^[\x21-\x7e]{6,2000}$/).test(v)
      && (k === "private_key" ? "Isi private key tidak lengkap. Salin lagi dari penyedia." : "Kunci harus satu kata tanpa spasi, paling sedikit 6 huruf. Salin lagi dari penyedia.");
  }
  const bad = refusedFields({
    provider_name: (t("provider_name").length < 2 || t("provider_name").length > 80) && "Tulis nama penyedia, 2 sampai 80 huruf." || long("provider_name", 80),
    mode: !Object.hasOwn(MODE_LABEL, mode) && "Pilih mode.", merchant_id: long("merchant_id", 120), client_key: long("client_key", 300),
    ...Object.fromEntries(channels.flatMap((c) => [
      [`bps_${c}`, fees[c].bps === null && "Isi persen seperti 0,7. Paling besar 10."],
      [`flat_${c}`, !(fees[c].flat >= 0 && fees[c].flat <= 100_000) && "Isi rupiah bulat, paling besar 100.000."],
    ])),
    ...wrongKey,
    bank_name: long("bank_name", 80), account_no: Boolean(account) && !/^\d{5,30}$/.test(account) && "Nomor rekening hanya angka, 5 sampai 30 angka.", account_name: long("account_name", 120),
    settle_days: days !== null && !(days >= 0 && days <= 30) && "Isi 0 sampai 30 hari.",
    paper_state: !Object.hasOwn(PAPER_LABEL, paper) && "Pilih keadaan perjanjian.", agreement_no: long("agreement_no", 80), agreement_on: Boolean(t("agreement_on")) && !day(t("agreement_on")) && "Pilih tanggal yang benar.",
    note: long("note", 500),
  });
  if (bad) return bad;
  return { keys, x: {
    providerName: t("provider_name"), merchantId: t("merchant_id") || null, clientKey: t("client_key") || null, mode, channels, fees: fees as ProviderInput["fees"], bankName: t("bank_name") || null,
    accountNo: account || null, accountName: t("account_name") || null, settleDays: days, paperState: paper, agreementNo: t("agreement_no") || null, agreementOn: t("agreement_on") || null, note: t("note") || null,
  } };
}

/** What KlinikMu still needs before it can connect the provider, in the order of the form. A private key is asked by some providers only. */
export function missing(v: ProviderView | null): string[] {
  if (!v) return ["Nama penyedia", "Merchant ID", "Cara bayar", "Secret key", "Kunci webhook", "Rekening pencairan", "Perjanjian"];
  return ([
    ["Merchant ID", v.merchantId], ["Cara bayar", v.channels.length], ["Secret key", v.keys.secret_key], ["Kunci webhook", v.keys.webhook_secret],
    ["Rekening pencairan", v.bankName && v.accountNo && v.accountName], ["Perjanjian yang sudah ditandatangani", v.paperState === "signed"],
  ] as [string, unknown][]).filter(([, ok]) => !ok).map(([k]) => k);
}
