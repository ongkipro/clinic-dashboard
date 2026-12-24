// The parts of the page templates that many pages build with (PAGE-PARTS.md of the Volum look): person cells, settings frame, form rows, link
// cards, worklist rows. Also where the header's branch switch ends. Widths are measured in the browser.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ROLES } from "../../src/auth/policy";
import { landingFor, menuFor, sayaFor } from "../../src/components/shell/nav";
import { switchTarget } from "../../src/components/shell/switch-target";
import { FormFoot, FormRow, FormSection } from "../../src/components/templates/form-page";
import { initialsOf, ItemCell, PersonCell } from "../../src/components/templates/person";
import { LinkCards, WorkRow } from "../../src/components/templates/rows";
import { DetailPage, ListPage, PageTitle } from "../../src/components/templates/templates";
import { SettingsFrame } from "../../src/components/templates/settings-frame";
import { Field } from "../../src/components/ui/field";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

describe("PersonCell", () => {
  it("shows initials, the name and one line; the bracket that repeats the role is only read aloud", () => {
    const out = html(h(PersonCell, { name: "Rina Oktaviani (FO/Kasir Kemang)", role: "FO/Kasir", detail: "FO/Kasir", href: "/staf/1" }));
    expect(out).toContain(">RO<");
    expect(out).toContain('Rina Oktaviani<span class="sr-only"> (FO/Kasir Kemang)</span>');
    expect(out).toMatch(/^<a [^>]*href="\/staf\/1"/);
    expect(html(h(PersonCell, { name: "Rina (FO/Kasir)" }))).toContain(">Rina (FO/Kasir)<");
  });
  it("initials leave out titles and brackets", () => {
    for (const [name, of] of [["dr. Larasati Kusumawardhani, Sp.DVE", "LK"], ["Maya", "MA"], ["Sinta Ayu Dewi (Dokter)", "SD"], ["", "ST"]]) expect(initialsOf(name), name).toBe(of);
  });
  it("a name is ink, never accent text, and only phrasing elements, so it may stand in a <p>", () => {
    for (const out of [html(h(PersonCell, { name: "Sinta", href: "/pasien/1", detail: "RM-1" })), html(h(ItemCell, { name: "Serum", code: "SR-1", href: "/katalog/1" }))]) {
      expect(out).not.toContain("text-primary");
      expect(out).toContain("text-foreground");
      expect(out).not.toMatch(/<(div|p)\b/);
    }
  });
});

describe("settings and forms", () => {
  it("the section column marks one current page and names the runs once", () => {
    const items = [{ href: "/a", label: "Jam Buka", icon: h("svg"), active: true, group: "Klinik" }, { href: "/b", label: "Ruang", icon: h("svg"), group: "Klinik" }, { href: "/c", label: "Pajak", icon: h("svg"), group: "Kasir" }];
    const out = html(h(SettingsFrame, { label: "Bagian pengaturan", items, children: "ISI" }));
    expect(out.match(/aria-current="page"/g)).toHaveLength(1);
    expect(out.match(/>Klinik</g)).toHaveLength(1);
    expect(out.match(/>Kasir</g)).toHaveLength(1);
    expect(out).toContain('aria-label="Bagian pengaturan: Jam Buka"');
    const rows = out.match(/<a [^>]*chip-item[^>]*>.*?<\/a>/g) ?? [];
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(r).toContain('data-slot="tile"');
  });
  it("a Field keeps its label, help and error ids inside a section; the foot stands in the card", () => {
    const out = html(h(FormSection, { title: "Umum", foot: h(FormFoot, { note: "Catatan", children: h("button", null, "Simpan") }), children: [
      h(Field, { key: 1, label: "Nama", help: "Bantuan", error: "Isi nama.", children: (c) => h("input", c) }),
      h(FormRow, { key: 2, label: "Status", children: "Aktif" }),
    ] }));
    expect(out).toMatch(/<label for="([^"]+)"[^>]*>Nama<\/label><input id="\1" aria-describedby="\1-e \1-h"/);
    expect(out.indexOf("Status")).toBeLessThan(out.indexOf("Simpan"));
    expect(out).toMatch(/Simpan<\/button><\/div><\/div><\/div><\/section>$/);
  });
});

describe("rows", () => {
  it("a worklist row reads name, badge, next step, then the quiet action", () => {
    const out = html(h(WorkRow, { name: "Sinta", person: true, lead: "09.00", badge: "BADGE", next: h("button", null, "Panggil"), more: h("button", null, "Tutup") }));
    const at = ["09.00", "Sinta", "BADGE", "Panggil", "Tutup"].map((x) => out.indexOf(x));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(at).not.toContain(-1);
  });
  it("a card is one link with its title and line", () => {
    expect(html(h(LinkCards, { label: "Laporan", items: [{ href: "/laporan/x", title: "Omzet", note: "Per bulan", icon: h("svg") }] })).match(/<a /g)).toHaveLength(1);
    expect(html(h(LinkCards, { label: "Laporan", items: [{ href: "/laporan/x", title: "Omzet", note: "Per bulan", icon: h("svg") }] }))).toMatch(/class="tile f2/);
  });
});

describe("the page a branch switch ends on", () => {
  const ID = "00000000-0000-4000-8000-000000000001";
  it("is the page the user was on, for every page of every role, without the old branch in the address", () => {
    for (const role of ROLES) {
      for (const p of [...menuFor(role).flatMap((g) => g.pages), ...sayaFor(role)]) expect(switchTarget(role, p.href), `${role} ${p.href}`).toBe(p.href);
    }
    expect(switchTarget("pharmacist", `/stok/kartu?cabang=${ID}&q=serum`)).toBe("/stok/kartu?q=serum");
    expect(switchTarget("owner", "/saya")).toBe("/saya");
  });
  it("is the list for a record of the old branch, and the record itself when it belongs to the clinic", () => {
    expect(switchTarget("fo_cashier", `/kasir/${ID}`)).toBe("/kasir");
    expect(switchTarget("fo_cashier", `/pasien/${ID}?tab=kunjungan`)).toBe(`/pasien/${ID}?tab=kunjungan`);
  });
  it("is the role's start page for a page of another role and for any other address", () => {
    const start = landingFor("fo_cashier").href;
    for (const bad of ["/keuangan/ringkasan", "/tidak-ada", "https://jahat.example/kasir", "//jahat.example/kasir", "/\\jahat.example/kasir", "/\t/jahat.example/kasir", "/.//jahat.example/kasir", "javascript:alert(1)", "", null, undefined, 5, `/kasir?${"x".repeat(3000)}`]) {
      expect(switchTarget("fo_cashier", bad), String(bad).slice(0, 40)).toBe(start);
    }
  });
});

describe("page and record heads", () => {
  const act = { label: "Buat Janji", href: "/jadwal/baru", icon: h("svg", { "data-icon": "a" }) };
  it("a head action carries its icon before the word, inline and in the list card's page", () => {
    expect(html(h(PageTitle, { title: "X", action: act }))).toMatch(/<svg data-icon="a"><\/svg>Buat Janji<\/a>/);
    expect(html(h(ListPage, { title: "X", subtitle: "SATU BARIS", state: { kind: "rows" } }))).toContain("SATU BARIS");
  });
  it("a record has its avatar, name, facts and actions in one card, and side sections in the side column", () => {
    const out = html(h(DetailPage, { title: "Rina Oktaviani (Dokter)", role: "Dokter", avatar: true, facts: [["Cabang", "Kemang"]], primaryAction: act,
      sections: [{ id: "b", label: "KONTAK", side: true, content: "x" }, { id: "a", label: "IDENTITAS", content: "y" }] }));
    const at = ['data-slot="record-head"', ">RO<", "<h1", "Buat Janji", "Kemang", "</header>", "IDENTITAS", "<aside", "KONTAK"].map((x) => out.indexOf(x));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(at).not.toContain(-1);
    expect(html(h(DetailPage, { title: "X", sections: [{ id: "a", label: "A", content: "y" }] }))).not.toMatch(/record-head|<aside/);
  });
  it("the mark of a record: a person's round initials, also by name, and for a thing its icon on a solid plate", () => {
    expect(html(h(PageTitle, { title: "Piutang Eka", avatar: "Eka Wulandari" }))).toContain(">EW<");
    expect(html(h(PageTitle, { title: "PO-1", avatar: h("svg", { "data-icon": "po" }) }))).toMatch(/data-slot="tile" data-size="lg" data-solid="true"[^>]*><span[^>]*><svg data-icon="po">/);
  });
  it("a scene takes the place of the state's icon", () => {
    const empty = (art?: React.ReactNode) => html(h(ListPage, { title: "X", state: { kind: "empty", message: "Kosong.", art } }));
    expect(empty()).toContain("lucide-inbox");
    expect(empty(h("svg", { "data-art": "scene" }))).not.toContain("lucide-inbox");
  });
});
