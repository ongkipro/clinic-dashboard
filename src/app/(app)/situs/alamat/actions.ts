"use server";
// Alamat Situs: the subdomain before the first publication and the clinic's own domains (drizzle/0426). Each act on a domain carries the form's
// idempotency key, so a second press is the same request; the database decides who may and what is still possible.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type pg from "pg";
import { withTenantContext } from "../../../../db/rls/context";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { CommandError, type ErrorCode, runCommand } from "../../../../lib/command";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { addDomain, checkDomainNow, checkSlug, removeDomain, setMainDomain, setSlug, type SlugAnswer } from "../../../../modules/public-site/domains/db";
import { cleanDomain, type DomainShape } from "../../../../modules/public-site/domains/rules";
import { clinicHostName, clinicSiteConfig } from "../../../../modules/public-site/hosts";

// n: a known answer moves it and the form draws a new key; an unknown outcome keeps both (HYG-AUDIT-22).
export type AddressState = { error?: string; ok?: string; n?: number };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Owner dan Admin Pusat yang bisa mengatur domain klinik.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_NOT_FOUND: "Domain ini sudah dilepas. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Nama domain belum benar. Contoh: klinikanda.co.id",
  ERR_DOMAIN_SITE: "Terbitkan situs klinik dulu. Domain sendiri bisa dipasang sesudahnya.",
  ERR_DOMAIN_EXISTS: "Alamat ini sudah ada di daftar domain klinik.",
  ERR_DOMAIN_LIMIT: "Klinik bisa memasang paling banyak dua domain. Lepas dulu yang tidak dipakai.",
  ERR_DOMAIN_TAKEN: "Domain ini sudah dipakai klinik lain. Hubungi KlinikMu bila domain ini milik Anda.",
  ERR_RATE_LIMITED: "Baru saja diminta. Coba lagi setelah satu menit.",
  ERR_SLUG_TAKEN: "Nama ini sudah dipakai klinik lain. Pilih nama lain.",
  ERR_SLUG_RESERVED: "Nama ini tidak bisa dipakai. Pilih nama lain.",
  ERR_SLUG_INVALID: "Pakai 3 sampai 63 huruf kecil, angka, atau tanda hubung.",
  ERR_SLUG_IMMUTABLE: "Nama ini sudah tetap sejak situs pertama kali terbit.",
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const SENT = /^(ERR_[A-Z_]+):/;

type Work = (db: pg.PoolClient) => Promise<string>;
async function act(prev: AddressState, f: FormData, command: string | null, body: Record<string, string | boolean | null>, work: Work): Promise<AddressState> {
  const n = (prev.n ?? 0) + 1;
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, n };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, n: prev.n };
  const key = String(f.get("key") ?? "");
  if (command && !UUID.test(key)) return { error: "Formulir kedaluwarsa. Muat ulang halaman lalu coba lagi.", n };
  // The definers raise "ERR_CODE: detail"; inside runCommand it must be a CommandError to be a stored answer.
  const coded = async (db: pg.PoolClient) => work(db).catch((e: Error) => { const c = SENT.exec(e.message)?.[1]; throw c && COPY[c] ? new CommandError(c as ErrorCode) : e; });
  try {
    const ok = await withTenantContext(await appPool(), rc.active.context, async (db) => {
      if (!command) return coded(db);
      const r = await runCommand(db, { command, key, body }, async () => ({ ok: await coded(db) }));
      if (!r.ok) throw r.error;
      return r.result.ok;
    });
    revalidatePath("/situs", "layout");
    return { ok, n };
  } catch (e) {
    if (e instanceof CommandError && COPY[e.code]) return { error: COPY[e.code], n };
    return { error: "Belum pasti tersimpan. Muat ulang halaman untuk melihat keadaannya.", n: prev.n };
  }
}

/** While typing: is this subdomain free? null when it cannot be told now. */
export async function checkSlugAction(slug: string): Promise<SlugAnswer | null> {
  if (typeof slug !== "string" || slug.length > 80) return "invalid";
  const rc = await requestContext();
  if (rc.kind !== "ok") return null;
  try {
    return await withTenantContext(await appPool(), rc.active.context, (db) => checkSlug(db, slug));
  } catch {
    return null;
  }
}

export async function setSlugAction(prev: AddressState, f: FormData): Promise<AddressState> {
  const slug = String(f.get("slug") ?? "").trim().toLowerCase();
  return act(prev, f, null, {}, async (db) => { await setSlug(db, slug); return "Alamat situs tersimpan."; });
}

export async function addDomainAction(prev: AddressState, f: FormData): Promise<AddressState> {
  const n = (prev.n ?? 0) + 1;
  const domain = cleanDomain(String(f.get("domain") ?? "")), shape = String(f.get("shape") ?? "") as DomainShape, main = f.get("main") === "on";
  const c = clinicSiteConfig();
  if (c.adapter === "off") return { error: "Domain sendiri belum dibuka. Hubungi KlinikMu.", n };
  // Our own hosts and names are refused by the same reading as a request's Host header.
  if (!domain || domain.endsWith(`.${c.base}`) || clinicHostName(domain + c.port, c)?.kind !== "own") return { error: COPY.ERR_INVALID_INPUT, n };
  if (shape !== "www" && shape !== "booking" && shape !== "bare") return { error: "Pilih alamat yang ingin dipakai.", n };
  return act(prev, f, "site_domain_add", { domain, shape, main }, async (db) => {
    await addDomain(db, domain, shape, main);
    return `${domain} ditambahkan. Lanjutkan dengan memasang data DNS di bawah ini.`;
  });
}

const idOf = (f: FormData) => { const id = String(f.get("id") ?? ""); return UUID.test(id) ? id : null; };
export async function checkDomainAction(prev: AddressState, f: FormData): Promise<AddressState> {
  const id = idOf(f);
  if (!id) return { error: COPY.ERR_NOT_FOUND, n: (prev.n ?? 0) + 1 };
  return act(prev, f, null, {}, async (db) => { await checkDomainNow(db, id); return "Pemeriksaan diminta. Hasilnya tampil di sini dalam beberapa menit."; });
}
export async function setMainAction(prev: AddressState, f: FormData): Promise<AddressState> {
  const id = idOf(f), sub = f.get("id") === "sub";
  if (!id && !sub) return { error: COPY.ERR_NOT_FOUND, n: (prev.n ?? 0) + 1 };
  return act(prev, f, "site_domain_set_main", { id }, async (db) => {
    const r = await setMainDomain(db, id);
    return r === "sub" ? "Situs kembali memakai alamat KlinikMu." : r === "now" ? "Alamat utama sudah diganti." : "Domain ini menjadi alamat utama begitu siap.";
  });
}
export async function removeDomainAction(prev: AddressState, f: FormData): Promise<AddressState> {
  const id = idOf(f);
  if (!id) return { error: COPY.ERR_NOT_FOUND, n: (prev.n ?? 0) + 1 };
  return act(prev, f, "site_domain_remove", { id }, async (db) => { await removeDomain(db, id); return "Domain dilepas. Situs memakai alamat KlinikMu."; });
}
