"use client";
import { blockerLabel } from "../../../modules/vendor/checklist/labels";
import { OTHER_SESSION, pageSession, sendJson, STEP_UP_NEEDED, stepUp } from "./step-up";
// Console write from the browser: JSON POST to /vendor/api/console/<action> (src/proxy.ts
// allows nothing else). Maps refusals to UI-5 copy; raw codes are never shown.
export type PostResult = { ok: true; data: Record<string, unknown> } | { ok: false; message: string };

const COPY: Record<string, string> = {
  totp_not_verified: STEP_UP_NEEDED,
  other_session: OTHER_SESSION,
  role_not_held: "Peran Anda tidak mengizinkan aksi ini.",
  ip_not_allowed: "Aksi ini hanya bisa dari jaringan kantor KlinikMu.",
  processor_agreement: "Owner klinik belum menyetujui Perjanjian Pengolahan Data. Penyiapan belum bisa dimulai.",
  clinic_already_created: "Klinik ini sudah dibuat untuk Owner yang sama dengan isian yang berbeda, dan masih Penyiapan. Buka dari daftar Klinik untuk memeriksanya.",
  owner_or_invitation_exists: "Klinik ini sudah punya Owner atau undangan Owner yang masih berlaku.",
  owner_exists: "Klinik ini sudah punya Owner.",
  invite_not_open: "Undangan ini sudah tidak berlaku. Muat ulang halaman.",
  not_pending: "Undangan ini sudah tidak menunggu persetujuan.",
  not_a_step: "Status klinik sudah berubah. Muat ulang halaman.",
  not_onboarding: "Penyiapan klinik ini sudah selesai, jadi daftarnya tidak bisa diubah lagi.",
  already_vendor_staff: "Email ini sudah terdaftar di tim KlinikMu.",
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
  invoice_closed: "Tagihan ini sudah dibebaskan, jadi tidak ada PPh yang dipotong. Tolak bukti potongnya.",
  review_held: "Tagihan bulan ini masih tertahan karena keputusan pajak belum lengkap. Tinjauan bisa ditutup setelah itu.",
  review_checking: "Pembayaran ini masih dicek tiap jam ke AutoLaris. Tinjauannya bisa ditutup 24 jam setelah batas bayarnya lewat, atau lebih cepat bila sudah terbayar.",
  review_holds_bill: "Klinik belum bisa membayar tagihan ini lewat QRIS atau VA karena pembayaran ini belum berakhir. Pastikan ke AutoLaris dananya tidak masuk, lalu minta klinik membayar lewat transfer bank dan catat transfernya, atau ajukan pembebasan. Tinjauan bisa ditutup setelah tagihannya selesai.",
  review_moved: "Tinjauan ini sudah berubah. Muat ulang halaman lalu periksa lagi.",
  slip_own: "Bukti potong ini Anda kirim sendiri dari klinik. Orang Keuangan lain yang harus memeriksanya.",
  close_payments_first: "Ini satu-satunya status lunas. Tutup dulu pembayaran lewat QRIS dan VA, lalu ubah status ini.",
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
  invalid_support_email: "Email dukungan belum benar. Contoh: nama@klinik.id.",
  invalid_support_phone: "Telepon dukungan ditulis +62 diikuti 8–13 angka.",
  invalid_storage_locations: "Lokasi penyimpanan: pilih jenis, isi penyedia dan region (2–60 karakter), dan kode negara dua huruf.",
  profile_missing: "Profil perusahaan belum dibuat. Minta operator server menyiapkannya.",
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
  // 0429 Fitur Khusus Klinik, Desain Situs Klinik
  flag_moved: "Fitur ini sudah berubah untuk klinik itu. Muat ulang halaman.",
  design_flag_off: "Izin desain khusus klinik ini tidak aktif. Aktifkan dulu di Situs Klinik, bagian Izin.",
  design_moved: "Desain klinik ini sudah berubah. Muat ulang halaman.",
  design_not_opened: "Buka pratinjaunya dulu. Desain baru bisa dipakai setelah tampil tanpa gangguan.",
  design_unknown: "Desain ini tidak ada di versi aplikasi yang sekarang. Pilih desain lain.",
  // 0399 Gangguan & Pengumuman
  invalid_notice_title: "Judul ditulis 3 sampai 120 huruf, dalam satu baris.",
  invalid_notice_body: "Keterangan ditulis 10 sampai 1.000 huruf.",
  invalid_notice_clinics: "Pilih minimal satu klinik yang belum ditutup.",
  invalid_notice_start: "Isi waktu mulai. Gangguan tidak bisa mulai di waktu yang akan datang.",
  invalid_notice_end: "Waktu selesai harus sesudah waktu mulai dan belum lewat.",
  invalid_notice_update: "Tulis kabar untuk klinik, 3 sampai 1.000 huruf.",
  invalid_notice_known: "Isi kapan KlinikMu mengetahuinya. Waktunya tidak boleh di masa depan.",
  invalid_notice_told: "Isi kapan, lewat apa, dan siapa yang dikabari. Waktunya sesudah KlinikMu mengetahuinya.",
  notice_published: "Sudah diterbitkan, jadi isinya tidak bisa diubah. Tambahkan kabar atau tarik lalu buat baru.",
  notice_closed: "Sudah ditutup. Buat yang baru bila masih diperlukan.",
  notice_not_a_step: "Statusnya sudah berubah. Muat ulang halaman.",
  notice_not_started: "Belum waktunya mulai. Berjalan bisa dipilih sejak waktu mulainya.",
  stale_notice: "Baru saja diubah orang lain. Muat ulang halaman lalu ulangi.",
  publish_all_owner_only: "Untuk semua klinik hanya Pemilik Platform yang bisa menerbitkan. Draf Anda sudah tersimpan.",
  // HYG-AUDIT-94 Pengajuan Demo
  became_tenant: "Pengajuan ini sudah menjadi klinik pelanggan. Datanya mengikuti kontrak kliniknya.",
  already_applied: "Nomor WhatsApp ini sudah punya pengajuan yang masih berjalan. Buka dari daftar Pengajuan Demo.",
  stale_follow: "Tindak lanjut ini baru saja diubah orang lain. Muat ulang halaman lalu ubah lagi.",
  clinic_has_application: "Klinik ini sudah terhubung ke pengajuan lain, atau penyiapannya sudah berjalan.",
  // 0402, 0404, 0554 Klinik
  name_moved: "Nama klinik ini sudah berubah. Muat ulang halaman lalu periksa lagi.",
  same_name: "Nama ini sama dengan yang tersimpan.",
  stale_contact: "Kontak ini baru saja diubah orang lain. Muat ulang halaman lalu ubah lagi.",
  contact_unreachable: "Isi nomor WhatsApp atau email, paling sedikit salah satu.",
  invalid_whatsapp: "Tulis nomor WhatsApp seperti 0812 3456 7890.",
  invalid_email: "Tulis email seperti nama@klinik.id.",
  not_note_writer: "Hanya penulis catatan atau Pemilik Platform yang bisa menariknya.",
  export_missing: "Klinik belum mengunduh datanya sejak mulai keluar. Tunggu unduhannya, atau tulis kenapa tidak ada.",
  not_due: "Masa simpannya belum lewat, jadi belum perlu dikabari.",
  told_recently: "Pengaju baru saja dikabari. Tunggu sampai 3 x 24 jam sejak kabar itu.",
  not_cleared: "Data ini belum dihapus. Muat ulang halaman.",
  already_cleared: "Data ini sudah dihapus. Muat ulang halaman.",
  // 0415 Pemulihan Akses
  recovery_open: "Orang ini masih punya permintaan pemulihan yang berjalan. Selesaikan atau batalkan dulu yang itu.",
  recovery_moved: "Permintaan ini sudah berubah atau selesai. Muat ulang halaman.",
  recovery_expired: "Permintaan ini sudah lewat 24 jam. Periksa orangnya lagi, lalu ajukan ulang.",
  recovery_team: "Orang ini juga anggota tim KlinikMu. Hanya Pemilik Platform yang mengajukannya, lewat pilihan Tim KlinikMu.",
  recovery_no_approver: "Belum ada Pemilik Platform lain yang bisa menyetujui. Tambahkan dulu di Tim, lengkap dengan autentikatornya.",
  recovery_self: "Ini akun Anda sendiri. Minta orang lain di tim mengurusnya.",
  recovery_asker: "Anda yang mengajukan. Pemilik Platform lain yang harus menyetujui.",
  // VW-3 WhatsApp klinik
  waba_live_missing: "Sambungan ke Meta belum dipasang di server ini.",
  waba_clinic_state: "WhatsApp hanya bisa dihubungkan saat klinik dalam Penyiapan atau Aktif.",
  waba_exists: "Klinik ini sudah terhubung ke WhatsApp. Muat ulang halaman.",
  waba_none: "WhatsApp klinik ini belum terhubung. Muat ulang halaman.",
  waba_taken: "Akun WhatsApp ini sudah dipakai klinik lain.",
  waba_code_refused: "Meta tidak menerima ID bisnis ini. Pastikan klinik sudah selesai mendaftar di halaman Meta, lalu ulangi.",
  waba_permission: "Klinik belum memberi KlinikMu izin untuk akun WhatsApp-nya. Minta klinik mengulang pendaftaran di halaman Meta.",
  waba_number_unknown: "Nomor dan ID nomor ini tidak cocok dengan akun WhatsApp klinik di Meta. Periksa keduanya di WhatsApp Manager.",
  waba_storage: "Nomor ini terdaftar tanpa penyimpanan data di Indonesia. Lepaskan dulu pendaftarannya di Meta, lalu tekan Periksa Lagi.",
  waba_app_number: "Nomor yang tetap dipakai di aplikasi WhatsApp Business belum bisa dihubungkan. Pakai nomor lain.",
  waba_not_ready: "Akun WhatsApp ini belum siap. Tekan Periksa Lagi dulu.",
  waba_verify_first: "Klinik harus menyelesaikan verifikasi bisnis di Meta dulu. Sebelum itu paling banyak 2 nomor.",
  waba_number_cap: "Paling banyak 20 nomor untuk satu klinik.",
  waba_branch_taken: "Cabang ini sudah punya nomor. Muat ulang halaman.",
  waba_number_taken: "Nomor ini sudah terdaftar, di klinik ini atau klinik lain.",
  waba_provider: "Meta belum menjawab. Coba Periksa Lagi beberapa menit lagi.",
  waba_number_waits: "Nomor sudah tersimpan, tetapi Meta belum menjawab. Muat ulang halaman, lalu tekan Periksa Lagi.",
  item_moved: "Butir ini baru saja diubah orang lain. Muat ulang halaman lalu ubah lagi.",
  human_moved: "Catatan ini baru saja diubah orang lain. Muat ulang halaman lalu ulangi.",
  key_withdrawn: "Kunci ini sudah dicabut. Muat ulang halaman.",
  domain_moved: "Keadaan domain ini sudah berubah. Muat ulang halaman.",
  domain_same_person: "Anda yang mencatat langkah ini. Orang lain di tim yang harus memastikannya.",
  recovery_name: "Cocokkan dulu nama di KTP dengan data klinik, lalu centang.",
  owner_recovers: "Staf ini hanya punya satu klinik. Owner klinik yang memulihkan aksesnya.",
  person_inactive: "Akun orang ini sudah tidak aktif di klinik atau tim, jadi aksesnya tidak bisa dipulihkan.",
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

async function send(action: string, body: unknown, session = pageSession(), again = false): Promise<PostResult> {
  let res: Response;
  try {
    res = await sendJson(action, body, session);
  } catch {
    return { ok: false, message: "Koneksi terputus. Coba Lagi." };
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.ok && data.ok) return { ok: true, data };
  // Refused before anything was written: the same request once more after the code.
  if (data.reason === "totp_not_verified" && !again && (await stepUp())) return send(action, body, session, true);
  // PR-59: a refused go-live names its first blocker.
  if (data.reason === "go_live_blocked" && typeof data.blocker === "string") return { ok: false, message: `Belum bisa mulai beroperasi: ${blockerLabel(data.blocker)}.` };
  return { ok: false, message: COPY[String(data.reason)] ?? COPY[String(data.code)] ?? "Permintaan tidak dapat diproses. Coba Lagi." };
}
