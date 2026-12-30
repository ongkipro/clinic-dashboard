// Impor Pasien: unknown headings chooser renders the proposal, unnamed heading label, help note and ignore option.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { UnknownHeadings } from "../../src/app/(app)/pasien/impor/files";
import { OPENING_SHEETS } from "../../src/modules/import/opening-sheet";

const patientCols = OPENING_SHEETS[0].columns;

describe("UnknownHeadings", () => {
  it("shows the proposal with its review help, labels an unnamed column, and renders the chosen label and empty prompt", () => {
    // 1 used column -> 10 free columns + "Pilih isinya" + "Abaikan kolom ini" = 12 options (combobox renders displayLabel in SSR).
    const html = renderToStaticMarkup(h(UnknownHeadings, {
      strange: [
        { at: 7, heading: "Allergi", near: "alergi" },
        { at: 8, heading: "", near: null },
      ],
      columns: patientCols,
      usedInFile: new Set(["kode_pasien"]),
      choices: { 7: "alergi", 8: "" },
      onPick: () => {},
    }));
    expect(html).toContain("Judul kolom yang belum dikenal");
    expect(html).toContain("Pilih isi tiap kolom ini. Kolom yang tidak diperlukan pilih Abaikan kolom ini.");
    expect(html).toContain("Kolom &quot;Allergi&quot;");
    expect(html).toContain(">alergi<");
    expect(html).toContain("Usulan dari judulnya. Periksa dulu.");
    expect(html).toContain("Kolom ke-9 (tanpa judul)");
    expect(html).toContain(">Pilih isinya<");

    // When a different choice is picked instead of the proposal, the proposal review help disappears.
    const changed = renderToStaticMarkup(h(UnknownHeadings, {
      strange: [{ at: 7, heading: "Allergi", near: "alergi" }],
      columns: patientCols,
      usedInFile: new Set(["kode_pasien", "nama", "tanggal_lahir", "jenis_kelamin", "kode_cabang"]),
      choices: { 7: "abaikan_8" },
      onPick: () => {},
    }));
    expect(changed).toContain("Kolom &quot;Allergi&quot;");
    expect(changed).not.toContain("Usulan dari judulnya. Periksa dulu.");
  });

  it("renders nothing when every heading is known", () => {
    const html = renderToStaticMarkup(h(UnknownHeadings, {
      strange: [],
      columns: patientCols,
      usedInFile: new Set(patientCols),
      choices: {},
      onPick: () => {},
    }));
    expect(html).toBe("");
  });
});
