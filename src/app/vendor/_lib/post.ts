"use client";
import { blockerLabel } from "../../../modules/vendor/checklist/labels";
// Console write from the browser: JSON POST to /vendor/api/console/<action> (src/proxy.ts
// allows nothing else). Maps refusals to UI-5 copy; raw codes are never shown.
export type PostResult = { ok: true; data: Record<string, unknown> } | { ok: false; message: string };

const COPY: Record<string, string> = {
  totp_not_verified: "Verifikasi dua langkah Anda sudah lebih dari 10 menit. Keluar lalu masuk kembali untuk melanjutkan.",
  role_not_held: "Peran Anda tidak mengizinkan tindakan ini.",
  ip_not_allowed: "Tindakan ini hanya dari jaringan kantor vendor.",
  processor_agreement: "Owner klinik belum menyetujui Perjanjian Pengolahan Data. Onboarding belum bisa dimulai.",
  owner_or_invitation_exists: "Klinik ini sudah punya Owner atau undangan Owner yang masih berlaku.",
  owner_exists: "Klinik ini sudah punya Owner.",
  not_pending: "Undangan ini sudah tidak menunggu persetujuan.",
  not_a_step: "Status klinik sudah berubah. Muat ulang halaman.",
  not_onboarding: "Klinik ini sudah tidak dalam onboarding; ceklis tidak bisa diubah lagi.",
  already_vendor_staff: "Email ini sudah terdaftar di Tim Vendor.",
  invitation_open: "Email ini masih punya undangan yang berlaku. Batalkan dulu bila ingin mengundang ulang.",
  self_change: "Anda tidak bisa mengubah akses Anda sendiri.",
  last_platform_owner: "Harus tetap ada satu Pemilik Platform aktif dengan autentikator.",
  dual_identity_not_approved: "Akun ini terhubung ke klinik tanpa persetujuan identitas ganda.",
  ERR_APPROVER_IS_REQUESTER: "Undangan harus disetujui Pemilik Platform lain, bukan yang membuatnya.",
  ERR_INVALID_INPUT: "Periksa kembali isian yang ditandai.",
  // T-103 Tagihan Server (UX-43)
  approver_is_requester: "Pengajuan harus disetujui Pemilik Platform lain, bukan yang membuatnya.",
  effective_month_passed: "Bulan berlaku sudah lewat. Ajukan ulang dengan bulan berikutnya.",
  requester_inactive: "Pembuat pengajuan sudah tidak aktif. Pengajuan tidak dapat disetujui.",
  // 0331 Pajak & Rekening, transfer bank, faktur pajak, bukti potong
  settlement_rule_first: "Setujui dulu status lunas dari AutoLaris. Sesudah itu QRIS dan VA bisa dibuka.",
  status_has_other_meaning: "Status ini sudah disetujui dengan arti lain.",
  key_reused: "Data ini sudah terkirim dengan isi berbeda. Muat ulang halaman.",
  reference_used: "Nomor referensi ini sudah dicatat untuk transfer lain.",
  bill_without_vat: "Tagihan ini terbit tanpa PPN, jadi tidak punya faktur pajak.",
  number_used: "Nomor faktur pajak ini sudah dipakai tagihan lain.",
  ERR_IDEMPOTENCY_CONFLICT: "Masih ada pengajuan sejenis yang menunggu keputusan.",
  ERR_VERSION_CONFLICT: "Pengajuan ini sudah diputuskan atau berubah. Muat ulang halaman.",
  ERR_NOT_FOUND: "Data ini sudah tidak ada. Muat ulang halaman.",
  ERR_UNAUTHENTICATED: "Sesi Anda berakhir. Masuk kembali.",
  // T-129 + HYG-024 Audit Export & Global Legal Templates
  rate_limited: "Batas ekspor 5 kali per 5 menit tercapai. Tunggu beberapa menit lalu coba lagi.",
  row_limit_exceeded: "Jumlah baris melebihi batas 10.000 baris. Persempit rentang waktu atau pilih satu klinik.",
  invalid_range: "Tanggal mulai tidak boleh lebih akhir dari tanggal selesai.",
  invalid_kind: "Jenis templat tidak dikenal.",
  invalid_body: "Isi templat harus teks polos minimal 20 karakter, tanpa tag HTML, dan hanya memakai token yang diizinkan.",
  ERR_RATE_LIMITED: "Batas ekspor tercapai. Tunggu beberapa menit lalu coba lagi.",
  ERR_LIMIT_EXCEEDED: "Jumlah baris melebihi batas ekspor. Persempit rentang waktu.",
  ERR_UNSUPPORTED_MEDIA_TYPE: "Format permintaan tidak didukung.",
  // HYG-AUDIT-2 (G-28, A-19, G-03, G-04)
  invalid_input: "Periksa kembali isian yang ditandai.",
  invalid_legal_name: "Nama badan usaha harus diawali PT, CV, Koperasi, Yayasan, Perum atau Persero.",
  invalid_nib: "NIB terdiri dari 13 angka.",
  invalid_pse_number: "Nomor PSE hanya huruf, angka, titik, garis miring atau tanda hubung (4–60 karakter).",
  invalid_npwp: "NPWP terdiri dari 15 atau 16 angka.",
  invalid_meta_business_id: "Meta Business ID terdiri dari 5–25 angka.",
  invalid_website: "Situs harus berupa alamat https:// yang lengkap.",
  invalid_privacy_url: "Tautan kebijakan privasi harus berupa alamat https:// yang lengkap.",
  invalid_support_email: "Email dukungan tidak valid.",
  invalid_support_phone: "Telepon dukungan ditulis +62 diikuti 8–13 angka.",
  invalid_storage_locations: "Lokasi penyimpanan: pilih jenis, isi penyedia dan region (2–60 karakter), dan kode negara dua huruf.",
  profile_missing: "Profil vendor belum dibuat. Hubungi operator platform.",
  checksum_mismatch: "Berkas ini tidak sama dengan pendapat hukum yang tercatat di profil.",
  stale: "Bukti ini sudah diganti. Muat ulang halaman.",
  not_approved: "Hanya bukti yang sudah disetujui yang bisa dicabut.",
  already_decided: "Ini sudah diputuskan. Muat ulang halaman.",
  config_changed: "Lokasi penyimpanan data berubah sejak bukti diajukan. Ajukan ulang buktinya.",
  expired: "Masa berlaku bukti sudah lewat. Ajukan ulang dengan tanggal yang benar.",
  not_opener: "Hanya pembuka sesi yang dapat memperpanjang atau mengakhirinya.",
  not_active: "Sesi ini sudah tidak aktif.",
  not_open: "Sesi ini sudah berakhir.",
  already_extended: "Sesi ini sudah pernah diperpanjang.",
  needs_owner_approval: "Sesi yang membaca data pribadi atau klinis tidak bisa diperpanjang. Ajukan sesi baru.",
  not_supportable: "Salah satu jenis data tidak boleh dibuka lewat sesi dukungan.",
  tenant_closed: "Klinik ini sudah ditutup.",
  already_pending: "Masih ada pengajuan sejenis yang menunggu keputusan.",
  not_found: "Data ini sudah tidak ada. Muat ulang halaman.",
  lockout: "Alamat jaringan Anda belum ada di daftar. Tambahkan alamatnya dulu agar Anda tidak terkunci.",
  // HYG-AUDIT-50: the IP range editor
  own_range: "Rentang ini memuat alamat jaringan Anda saat ini. Tambahkan rentang lain yang memuat alamat Anda dulu agar Anda tidak terkunci.",
  invalid_cidr: "Tulis rentang alamat dalam format CIDR, misalnya 203.0.113.0/24.",
  range_too_wide: "Rentang terlalu luas. Paling luas /16 untuk IPv4 atau /32 untuk IPv6.",
  already_present: "Rentang ini sudah ada di daftar.",
  mapped_range: "Tulis rentang IPv4 dalam bentuk IPv4, misalnya 203.0.113.0/24 (bukan ::ffff:…).",
  stale_roles: "Peran anggota ini sudah diubah orang lain. Muat ulang halaman lalu ubah lagi.",
  // HYG-AUDIT-94 Pengajuan Demo
  became_tenant: "Pengajuan ini sudah menjadi klinik pelanggan. Datanya mengikuti kontrak kliniknya.",
  not_due: "Masa simpannya belum lewat, jadi belum perlu dikabari.",
  not_cleared: "Data ini belum dihapus. Muat ulang halaman.",
  already_cleared: "Data ini sudah dihapus. Muat ulang halaman.",
  stale_state: "Status pengajuan ini sudah diubah orang lain. Muat ulang halaman lalu ubah lagi.",
};

// Two presses before the button has gone quiet are one request: a form's own `busy` is only known after the next render, and two
// "Tambah Klinik" requests made two clinics (d-start).
const underway = new Map<string, Promise<PostResult>>();

export function post(action: string, body: unknown): Promise<PostResult> {
  const key = `${action} ${JSON.stringify(body)}`;
  const same = underway.get(key);
  if (same) return same;
  const sent = send(action, body).finally(() => underway.delete(key));
  underway.set(key, sent);
  return sent;
}

async function send(action: string, body: unknown): Promise<PostResult> {
  let res: Response;
  try {
    res = await fetch(`/vendor/api/console/${action}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, message: "Koneksi terputus. Coba Lagi." };
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.ok && data.ok) return { ok: true, data };
  // PR-59: a refused go-live names its first blocker.
  if (data.reason === "go_live_blocked" && typeof data.blocker === "string") return { ok: false, message: `Belum bisa mulai beroperasi: ${blockerLabel(data.blocker)}.` };
  return { ok: false, message: COPY[String(data.reason)] ?? COPY[String(data.code)] ?? "Permintaan tidak dapat diproses. Coba Lagi." };
}
