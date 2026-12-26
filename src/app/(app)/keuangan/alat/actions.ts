"use server";
// Harga & Cicilan Alat (GF-6, 0515): owner and finance; every change is a new row.
import { str, UUID } from "../../../../lib/form";
import { rupiahOf } from "../../../../modules/settings/spec";
import { setDevicePrice } from "../../../../modules/safety/device-life";
import { goodsRun, type GoodsState, stay } from "../../stok/run";

export async function priceAction(p: GoodsState, f: FormData): Promise<GoodsState> {
  const [device, price, installment, day, until] = ["device", "price", "installment", "installment_day", "installment_until"].map((k) => str(f, k));
  if (!UUID.test(device)) return stay(p, "Periksa kembali isian.");
  const money = (x: string) => (x ? rupiahOf(x) : null), a = money(price), b = money(installment);
  const bad = (n: number | null) => n !== null && !(Number.isSafeInteger(n) && n >= 1 && n <= 1_000_000_000_000);
  if (bad(a)) return stay(p, "Tulis harga beli dengan angka rupiah, atau kosongkan.", "price");
  if (bad(b)) return stay(p, "Tulis cicilan per bulan dengan angka rupiah, atau kosongkan.", "installment");
  if (b !== null && !(/^\d{1,2}$/.test(day) && Number(day) >= 1 && Number(day) <= 31)) return stay(p, "Isi tanggal jatuh tempo, 1 sampai 31.", "installment_day");
  if (b !== null && !/^\d{4}-\d{2}-\d{2}$/.test(until)) return stay(p, "Pilih tanggal cicilan terakhir.", "installment_until");
  return goodsRun(p, f, { ok: "Harga dan cicilan disimpan.", where: "keuangan/alat", path: "/keuangan/alat", reason: { device_price: "Periksa harga, cicilan, dan tanggalnya." } }, (db, key) =>
    setDevicePrice(db, key, device, { price: a, installment: b, installmentDay: b === null ? null : Number(day), installmentUntil: b === null ? null : until }));
}
