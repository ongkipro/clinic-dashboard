// The content of the demo clinics (scripts/demo/fill.ts): the guard, the rules for public copy, and the pictures. That it fills a seeded clinic once and
// writes nothing the second time is checked where a seeded clinic exists: seed.test.ts.
import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ACCENT, asset, runFill, TREATMENT_PHOTO } from "../../scripts/demo/fill";
import branches from "../../scripts/demo/content/branches.json";
import clinic from "../../scripts/demo/content/clinic.json";
import consentTexts from "../../scripts/demo/content/consent-texts.json";
import doctors from "../../scripts/demo/content/doctors.json";
import services from "../../scripts/demo/content/services.json";
import site from "../../scripts/demo/content/site.json";
import treatments from "../../scripts/demo/content/treatments.json";
import { hasExif, sniff } from "../../src/modules/clinical/media/image";
import { validateDoctorPublicCopy } from "../../src/modules/public-site/doctors/db";
import { checkText } from "../../src/modules/public-site/rules/rules";
import { readableAccent } from "../../src/styles/tokens";
import { createHarness } from "../rls/harness";

const files = readdirSync(new URL("../../scripts/demo/assets/", import.meta.url), { recursive: true, encoding: "utf8" }).filter((f) => /\.(webp|png|jpg)$/.test(f)).sort();

describe("demo content", () => {
  it("is refused outside demo and staging, like the seed", async () => {
    const h = await createHarness();
    try {
      const o = { ownerDatabaseUrl: h.ownerUrl(), appDatabaseUrl: h.ownerUrl() };
      for (const env of [{}, { DEPLOY_ENV: "production" }, { DEPLOY_ENV: "local" }]) await expect(runFill({ ...o, env })).rejects.toMatchObject({ code: "NON_STAGING_ENV" });
      await h.admin.query(`update public.platform_environment set deploy_env = 'production' where id = 1`);
      await expect(runFill({ ...o, env: { DEPLOY_ENV: "staging" } })).rejects.toMatchObject({ code: "NON_STAGING_DB" });
      expect((await h.admin.query(`select 1 from public.audit_events limit 1`)).rowCount).toBe(0);
    } finally {
      await h.close();
    }
  }, 120_000);

  it("every public text passes the rules for public copy", () => {
    const shown: Record<string, string | null> = { brand: site.settings.brandName, oneLine: site.settings.oneLine };
    for (const [k, b] of Object.entries(branches)) Object.assign(shown, { [`${k}.name`]: b.name, [`${k}.address`]: b.address });
    for (const [k, t] of Object.entries(treatments)) {
      Object.assign(shown, { [`${k}.purpose`]: t.purpose, [`${k}.performedBy`]: t.performedBy, [`${k}.downtime`]: t.downtime, [`${k}.heroAlt`]: t.heroAlt });
      shown[`${k}.contraindications`] = services[t.code as keyof typeof services].contraindications; // the treatment page prints the catalogue's
    }
    expect(Object.entries(shown).flatMap(([field, text]) => checkText(field, text))).toEqual([]);
    for (const d of Object.values(doctors)) expect(validateDoctorPublicCopy({ ...d, showPhoto: false })).toEqual({ ok: true });
    expect(readableAccent(ACCENT).accent).toMatch(/^#[0-9A-Fa-f]{6}$/);
  });

  it("uses no store words, no em-dash, and leaves no blank to fill in", () => {
    const all = JSON.stringify([branches, clinic, consentTexts, doctors, services, site, treatments]);
    expect(all.match(/keranjang|checkout|pesanan|pembeli|pengiriman|—|\[isi/gi)).toBeNull();
  });

  it("every picture is under its limit, free of metadata, and used", () => {
    const used = [
      "site/cover.webp", "site/cover-kecil.webp", "site/tanda.webp", ...Object.values(treatments).map((t) => TREATMENT_PHOTO(t.publicSlug)), "dokter/larasati-kusuma.webp", "dokter/maya-paramitha.webp", "klinis/novi-hasil.jpg", ...files.filter((f) => /^(staf|produk)\//.test(f)), // these two folders: one for each person and product (seed.test.ts)
      ...clinic.photoPatients.flatMap((p) => ["1", "2"].flatMap((n) => p.angles.flatMap((a) => [`klinis/${p.file}-${n}-${a}.webp`, `klinis/${p.file}-${n}-${a}-kecil.webp`]))),
    ].sort();
    expect(files).toEqual(used);
    let total = 0;
    for (const f of files) {
      const b = asset(f);
      total += b.length;
      expect(b.length, f).toBeLessThanOrEqual((f === "site/cover.webp" ? 200 : 120) * 1024);
      expect(sniff(b)?.contentType, f).toBe(f.endsWith(".jpg") ? "image/jpeg" : "image/webp");
      expect(hasExif(b), f).toBe(false);
      // A WebP of the pictures holds image chunks only: no EXIF, XMP or colour profile.
      if (f.endsWith(".webp")) for (let i = 12; i < b.length; i += 8 + b.readUInt32LE(i + 4) + (b.readUInt32LE(i + 4) % 2)) expect(["VP8 ", "VP8L"], f).toContain(b.toString("latin1", i, i + 4));
    }
    expect(total).toBeLessThan(3 * 1024 * 1024);
  });
});
