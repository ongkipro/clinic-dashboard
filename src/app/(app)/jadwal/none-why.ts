// Plain Bahasa Indonesia copy and next-step links for why a day has no bookable hour (wave 39 row 3). Pure module.
import type { NoneWhy } from "../../../modules/scheduling/booking/booking";
import { DEVICE_LABEL, ROOM_LABEL } from "../pengaturan/cabang/labels";

const SET = new Set(["owner", "admin_pusat", "manager"]);
const TOP = new Set(["owner", "admin_pusat"]);
const OUTAGE = new Set(["owner", "admin_pusat", "manager", "fo_cashier", "central_cs"]);

export type NoneText = { text: string; ask?: string; fix?: { label: string; href: string } };

function placeLabel(w: NoneWhy): string {
  if (w.kind === "device") {
    const label = w.code ? DEVICE_LABEL[w.code] : undefined;
    return label ? (label.startsWith("Alat ") ? label : `Alat ${label}`) : "Alat";
  }
  return (w.code && ROOM_LABEL[w.code]) || "Ruang";
}

export function noneText(w: NoneWhy, i: { role: string; branch: string; date: string; staff: boolean }): NoneText | null {
  const c = `/pengaturan/cabang/${i.branch}`;
  const roster = `/jadwal-staf?cabang=${i.branch}&minggu=${i.date}`;
  const canSet = SET.has(i.role);
  const canTop = TOP.has(i.role);

  switch (w.why) {
    case "not_here":
      return {
        text: "Layanan ini tidak dibuka di cabang ini.",
        ...(canTop ? { fix: { label: "Atur Layanan Cabang", href: `${c}#layanan` } } : { ask: "Minta Owner atau Admin Pusat membukanya di Data Cabang." }),
      };
    case "no_place":
      return {
        text: `${placeLabel(w)} untuk layanan ini belum ada di cabang ini.`,
        ...(canSet
          ? { fix: { label: "Atur Ruang & Alat", href: `${c}#${w.kind === "device" ? "alat" : "ruang"}` } }
          : { ask: "Minta manajer cabang melengkapinya di Data Cabang." }),
      };
    case "nobody_may":
      if (i.staff) return { text: "Petugas yang dipilih tidak mengerjakan layanan ini di cabang ini. Pilih petugas lain." };
      return {
        text: "Belum ada petugas di cabang ini yang boleh mengerjakan layanan ini.",
        ...(canSet && w.item
          ? { fix: { label: "Atur Petugas Layanan", href: `/layanan/${w.item}/ubah#staf` } }
          : !canSet ? { ask: "Minta manajer cabang mengaturnya di Layanan." } : {}),
      };
    case "branch_ends":
      return { text: "Cabang ini sudah tidak buka pada tanggal itu." };
    case "no_hours":
      return {
        text: "Jam buka cabang ini belum diisi.",
        ...(canSet ? { fix: { label: "Isi Jam Buka", href: `${c}#jam` } } : { ask: "Minta manajer cabang mengisinya di Data Cabang." }),
      };
    case "closed_day":
      return {
        text: "Cabang tidak buka pada hari itu.",
        ...(canSet ? { fix: { label: "Atur Jam Buka", href: `${c}#jam` } } : {}),
      };
    case "closure": {
      const note = w.note?.trim();
      return {
        text: note ? `Cabang tutup pada tanggal itu: ${note}.` : "Cabang tutup pada tanggal itu.",
        ...(canSet ? { fix: { label: "Atur Hari Libur", href: `${c}#libur` } } : {}),
      };
    }
    case "closure_part":
    case "closure_shift": {
      const note = w.note?.trim();
      return {
        text: `Ada penutupan cabang pada tanggal itu${note ? `: ${note}` : ""}. Karena itu ${w.why === "closure_part" ? `tidak ada jam buka yang cukup untuk layanan ini${w.minutes ? ` (${w.minutes} menit)` : ""}` : `jam praktik petugas${i.staff ? " yang dipilih" : ""} tidak cukup untuk layanan ini`}.`,
        ...(canSet ? { fix: { label: "Atur Hari Libur", href: `${c}#libur` } } : {}),
      };
    }
    case "too_long":
      return {
        text: w.minutes ? `Jam buka pada tanggal itu tidak cukup panjang untuk layanan ini (${w.minutes} menit).` : "Jam buka pada tanggal itu tidak cukup panjang untuk layanan ini.",
        ...(canSet ? { fix: { label: "Atur Jam Buka", href: `${c}#jam` } } : {}),
      };
    case "over":
      return { text: "Jam buka hari ini sudah lewat, atau sisanya tidak cukup untuk layanan ini." };
    case "nobody_on":
      return {
        text: i.staff ? "Petugas yang dipilih tidak dijadwalkan praktik pada tanggal itu." : "Belum ada petugas layanan ini yang dijadwalkan pada tanggal itu.",
        ...(canSet ? { fix: { label: "Isi Jadwal Praktik", href: roster } } : { ask: "Minta manajer cabang mengisi Jadwal Praktik." }),
      };
    case "shift_over":
      return {
        text: `Jam praktik petugas ${i.staff ? "yang dipilih" : "layanan ini"} hari ini sudah lewat, atau sisanya tidak cukup untuk layanan ini.`,
        ...(canSet ? { fix: { label: "Atur Jadwal Praktik", href: roster } } : {}),
      };
    case "shift_short":
      return {
        text: "Jam praktik petugas yang tersisa pada tanggal itu tidak cukup untuk layanan ini.",
        ...(canSet ? { fix: { label: "Atur Jadwal Praktik", href: roster } } : { ask: "Minta manajer cabang mengisi Jadwal Praktik." }),
      };
    case "away":
      return {
        text: i.staff ? "Petugas yang dipilih berhalangan atau istirahat pada jam yang tersisa." : "Semua petugas layanan ini berhalangan atau istirahat pada jam yang tersisa.",
      };
    case "place_out":
      return {
        text: `${placeLabel(w)} tidak bisa dipakai selama jam praktik petugasnya pada tanggal itu.`,
        ...(OUTAGE.has(i.role) ? { fix: { label: "Buka Janji Terdampak", href: `/jadwal/terdampak?cabang=${i.branch}` } } : {}),
      };
    case "place_out_free":
      return {
        text: `${placeLabel(w)} tidak bisa dipakai pada jam petugasnya kosong.`,
        ...(OUTAGE.has(i.role) ? { fix: { label: "Buka Janji Terdampak", href: `/jadwal/terdampak?cabang=${i.branch}` } } : {}),
      };
    case "staff_full":
      return {
        text: i.staff ? "Petugas yang dipilih sudah penuh pada tanggal itu." : "Semua petugas layanan ini sudah penuh pada tanggal itu.",
      };
    case "place_full":
      return { text: `${placeLabel(w)} sudah penuh${w.out ? " atau tidak bisa dipakai" : ""} pada jam petugasnya kosong.` };
    case "no_match":
      return { text: "Petugas, ruang, dan alatnya tidak kosong pada jam yang sama." };
    case "only_own":
      return { text: "Yang masih kosong pada tanggal itu hanya jam janji ini sendiri." };
    default:
      return null;
  }
}
