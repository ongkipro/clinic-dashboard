// The preview of Dokumen Situs Klinik says what the public page will say, and names what saving will refuse. And the columns of Beranda.
import { describe, expect, it } from "vitest";
import { homeColumns } from "../../src/app/vendor/_lib/home-columns";
import { previewOf } from "../../src/app/vendor/templat/preview";
import { DEFAULT_LEGAL_TEMPLATES, renderLegalTemplate, validateLegalTemplate } from "../../src/modules/public-site/legal-templates";

const sample = { "klinik.nama": "Klinik Contoh", "klinik.alamat": "Jl. Contoh No. 1", "klinik.kontak": "0800-0000-0000", "klinik.email": "halo@klinik.example", "klinik.masa_kontak": "2 tahun", "vendor.nama": "KlinikMu" };

describe("preview of a site document", () => {
  it.each(Object.entries(DEFAULT_LEGAL_TEMPLATES))("%s reads as on the public site", (_kind, body) => {
    expect(previewOf(body, sample)).toEqual({ text: renderLegalTemplate(body, sample), wrong: [] });
  });
  it.each(["{{klinik.nama}}", "{{klinik.namaa}}", "{{ klinik.nama }}", "{{}}", "{{constructor}}", "{klinik.nama}", "{{klinik.nama}", "klinik.nama}}", "{{{klinik.nama}}}", "{{a{{klinik.nama}}", "<b>tebal</b>"])("%s: a warning exactly when saving refuses it", (part) => {
    const body = `Teks yang cukup panjang untuk disimpan. ${part}`;
    expect(previewOf(body, sample).wrong.length === 0).toBe(validateLegalTemplate(body).ok);
  });
  it("names the unknown code and leaves it as typed", () => {
    const p = previewOf("Halo {{klinik.namaa}}", sample);
    expect(p.text).toBe("Halo {{klinik.namaa}}");
    expect(p.wrong).toEqual(["Kode {{klinik.namaa}} tidak dikenal."]);
  });
});

describe("the two columns of Beranda", () => {
  const b = (id: string, total: number) => ({ id, total });
  const all = [b("disiapkan", 5), b("gangguan", 1), b("tagihan", 0), b("sesi", 1), b("aktivitas", 4)];
  const ids = (list: { id: string }[]) => list.map((x) => x.id);
  it("little to do: a block moves under the queue, the one that evens the columns out", () => {
    const c = homeColumns(all, 1, 0);
    expect(ids(c.work)).toEqual(["gangguan", "tagihan", "aktivitas"]);
    expect(ids(c.beside)).toEqual(["disiapkan", "sesi"]);
  });
  it("a full queue beside a longer right column: the short block moves", () => {
    expect(ids(homeColumns([b("disiapkan", 9), b("gangguan", 0), b("tagihan", 2), b("sesi", 0), b("aktivitas", 4)], 10, 0).work)).toEqual(["gangguan", "tagihan", "sesi"]);
  });
  it("much to do: every block keeps its place", () => {
    expect(ids(homeColumns(all, 8, 4).beside)).toEqual(["disiapkan", "sesi", "aktivitas"]);
  });
  it("never empties the right column", () => {
    expect(ids(homeColumns([b("disiapkan", 5), b("gangguan", 0)], 0, 0).beside)).toEqual(["disiapkan"]);
  });
});
