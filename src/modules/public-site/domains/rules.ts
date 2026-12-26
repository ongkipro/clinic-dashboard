// Own domains of a clinic (spec/08-DOMAIN-ROUTING.md, DOM-4 to DOM-6, DOM-10): the words and the pure rules, safe in the browser. What a clinic
// types, which records it must add, what each state and reason means. The database decides every state (site_domain_observe).

export type DomainShape = "www" | "booking" | "bare";
export type DomainState = "waiting" | "checking" | "active" | "failed" | "removed";
export const REASONS = ["txt_missing", "cname_wrong", "caa", "dns_error", "blocked", "probe_failed", "name_taken", "timeout", "certificate", "turnstile", "stopped", "clinic_closed"] as const;
export type DomainReason = (typeof REASONS)[number];

type Tone = "success" | "warning" | "danger" | "neutral";
export const STATE: Record<DomainState, { label: string; tone: Tone }> = {
  waiting: { label: "Menunggu DNS", tone: "warning" },
  checking: { label: "Sedang diperiksa", tone: "warning" },
  active: { label: "Aktif", tone: "success" },
  failed: { label: "Bermasalah", tone: "danger" },
  removed: { label: "Dilepas", tone: "neutral" },
};

/** What the clinic reads. The same code has a line for KlinikMu in REASON_CONSOLE. */
export function reasonText(reason: DomainReason, target: string): string {
  return ({
    txt_missing: "Data TXT belum terlihat. Pasang data di bawah ini, lalu tunggu sampai satu jam.",
    cname_wrong: `Domain belum mengarah ke ${target}. Periksa data CNAME.`,
    caa: "Pengaturan CAA domain menolak sertifikat. Izinkan letsencrypt.org dan pki.goog, atau hapus data CAA.",
    dns_error: "Server DNS domain tidak menjawab dengan benar. Hubungi tempat Anda membeli domain.",
    blocked: "Domain ini ditahan di Cloudflare. KlinikMu akan menghubungi Anda.",
    probe_failed: "Domain sudah terpasang, tetapi halamannya belum terbuka lewat alamat ini.",
    name_taken: "Domain ini sudah dipakai klinik lain. Hubungi KlinikMu.",
    timeout: "Tidak selesai pada waktunya. Betulkan pengaturan DNS, lalu periksa lagi.",
    certificate: "Sertifikat HTTPS sedang dibuat. Biasanya selesai dalam satu jam.",
    turnstile: "Menunggu KlinikMu menyelesaikan pemasangan. Tidak ada yang perlu Anda lakukan.",
    stopped: "Dihentikan oleh KlinikMu.",
    clinic_closed: "Dilepas karena langganan klinik berakhir.",
  } satisfies Record<DomainReason, string>)[reason];
}
export const REASON_CONSOLE: Record<DomainReason, string> = {
  txt_missing: "Data TXT belum ada", cname_wrong: "CNAME belum mengarah ke kita", caa: "CAA menolak sertifikat", dns_error: "DNS tidak menjawab",
  blocked: "Ditahan di Cloudflare", probe_failed: "Halaman tidak terbuka", name_taken: "Nama dipakai klinik lain", timeout: "Lewat waktu",
  certificate: "Menunggu sertifikat", turnstile: "Turnstile belum dipasang", stopped: "Dihentikan KlinikMu", clinic_closed: "Klinik ditutup",
};

// ── What is typed ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const SUFFIXES = new Set(["co.id", "or.id", "web.id", "my.id", "biz.id", "ac.id", "sch.id", "go.id", "net.id", "mil.id", "desa.id", "ponpes.id"]);

/** "https://www.KlinikAnda.co.id/" becomes "klinikanda.co.id"; null for what cannot be a domain of a clinic. The database checks again. */
export function cleanDomain(typed: string): string | null {
  if (/[@\s]/.test(typed.trim())) return null; // an address of a mailbox, or a sentence
  let d = typed.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/[/?#].*$/, "").replace(/\.$/, "");
  try {
    d = new URL(`http://${d}`).hostname; // turns é into xn-- as a browser does
  } catch {
    return null;
  }
  d = d.replace(/^www\./, "");
  const labels = d.split(".");
  if (d.length > 55 || labels.length < 2 || labels.length > 4 || !labels.every((l) => LABEL.test(l))) return null; // "booking." must still fit 64
  if (!/^(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(labels[labels.length - 1]) || SUFFIXES.has(d) || labels.includes("klinikmu")) return null;
  return d;
}

// ── Records ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type DnsRecord = { type: "TXT" | "CNAME"; name: string; fullName: string; value: string };
export const proofName = (domain: string) => `_klinikmu.${domain}`;
export const proofValue = (proof: string) => `klinikmu-site=${proof}`;

/** The records in the order they are added: the proof first, so that a domain at Cloudflare never shows Error 1014. */
export function records(domain: string, names: string[], proof: string, target: string): DnsRecord[] {
  const host = (full: string) => (full === domain ? "@" : full.slice(0, -(domain.length + 1)));
  const row = (type: DnsRecord["type"], fullName: string, value: string): DnsRecord => ({ type, name: host(fullName), fullName, value });
  return [row("TXT", proofName(domain), proofValue(proof)), ...names.map((n) => row("CNAME", n, target))];
}

export const SHAPES: { key: DomainShape; label: (d: string) => string; help: string }[] = [
  { key: "www", label: (d) => `www.${d}`, help: "Bisa di semua tempat pembelian domain. Paling mudah." },
  { key: "booking", label: (d) => `booking.${d}`, help: "Pilih ini bila klinik sudah punya situs lain yang tetap dipakai." },
  { key: "bare", label: (d) => d, help: "Hanya bila DNS domain dikelola di Cloudflare, atau penyedianya punya ALIAS atau ANAME." },
];

/** Where the DNS page is found. Only names of menus a person recognises; a menu moves, so each ends with the word to look for. */
export const PROVIDERS: { key: string; name: string; steps: string[] }[] = [
  { key: "cloudflare", name: "Cloudflare", steps: ["Masuk ke dash.cloudflare.com, lalu pilih domain klinik.", "Buka DNS, lalu Records, lalu Add record.", "Untuk data CNAME, matikan awan oranye sampai tertulis DNS only."] },
  { key: "cpanel", name: "Hosting dengan cPanel", steps: ["Masuk ke cPanel hosting klinik.", "Buka Zone Editor di bagian Domains.", "Pilih Manage di samping domain klinik, lalu Add Record."] },
  // Menu names as in the help pages hostinger.com/id/support/1583249 and hostinger.com/support/4410858 (read December 2026).
  { key: "hostinger", name: "Hostinger atau Niagahoster", steps: ["Masuk ke hPanel, buka Domains, lalu Domain portfolio.", "Pilih domain klinik, lalu buka DNS / Nameservers.", "Di DNS records, pilih jenis data, isi Name dan nilainya, lalu tambahkan."] },
  { key: "rumahweb", name: "Rumahweb", steps: ["Masuk ke akun Rumahweb, buka Domains, lalu My Domains.", "Pilih domain klinik, buka Nameservers, lalu DNS Management.", "Bila DNS Management belum aktif, aktifkan dulu di halaman itu."] },
  { key: "umum", name: "Tempat lain", steps: ["Masuk ke akun tempat Anda membeli domain.", "Buka daftar domain, lalu pilih domain klinik.", "Cari menu bernama DNS, DNS Management, atau Zone Editor.", "Tidak ketemu? Kirim data di atas ke layanan bantuan mereka dan minta dipasangkan."] },
];
