// What nearly every server action shares: the fields it reads (lib/form.ts), its answer to an unknown error (lib/unsure.ts), a stored file (lib/attachment.ts).
import { redirect } from "next/navigation";
import { expect, it, vi } from "vitest";
import { attachment } from "../../src/lib/attachment";
import { keep, str } from "../../src/lib/form";
import { unsure, UNSURE } from "../../src/lib/unsure";

it("keep gives back what was typed, never the key, the context or a file; str trims and is empty for a file", () => {
  const f = new FormData();
  for (const [k, v] of [["name", " Sari "], ["key", "k"], ["ctx_branch", "b"], ["$ACTION_ID", "x"]]) f.append(k, v);
  f.append("photo", new File(["x"], "x.png"));
  expect(keep(f)).toEqual({ name: " Sari " });
  expect([str(f, "name"), str(f, "photo"), str(f, "none")]).toEqual(["Sari", "", ""]);
});

it("an unknown error is logged by name and SQLSTATE only, a redirect passes on", () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(unsure("kasir", Object.assign(new Error("Sari 0812"), { code: "08006" }))).toBe(UNSURE);
  expect(unsure("kasir", null, "Coba lagi.")).toBe("Coba lagi.");
  expect(log.mock.calls).toEqual([["kasir: action failed", { error: "Error", code: "08006" }], ["kasir: action failed", { error: "unknown", code: undefined }]]);
  let thrown: unknown;
  try { redirect("/masuk"); } catch (e) { thrown = e; }
  expect(() => unsure("kasir", thrown)).toThrow("NEXT_REDIRECT");
  expect(log).toHaveBeenCalledTimes(2);
  log.mockRestore();
});

it("a stored file is an attachment with its own type, never cached", async () => {
  const r = attachment({ fileName: 'surat "a"/b.pdf', mediaType: "application/pdf", content: Buffer.from("isi"), sha256: "ab" });
  expect(Object.fromEntries(r.headers)).toEqual({ "content-type": "application/pdf", "content-disposition": 'attachment; filename="surat__a__b.pdf"', "x-content-type-options": "nosniff", "cache-control": "private, no-store", "x-checksum-sha256": "ab" });
  expect(await r.text()).toBe("isi");
});
