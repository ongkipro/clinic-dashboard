import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Notice } from "../../src/components/ui/notice";

const ALLOW: Record<string, { count: number; reason: string }> = {
  "src/app/(app)/pendampingan/forms.tsx": { count: 1, reason: "the row of an allergy question inside a form" },
  "src/app/(app)/ruang/device-form.tsx": { count: 1, reason: "the label of a clinical checkbox" },
  "src/app/(app)/ruang/notes-due.tsx": { count: 1, reason: "a collapsible list of due notes" },
  "src/components/shell/attendance-line.tsx": { count: 1, reason: "a frame-level reminder strip in the shell" },
  "src/components/shell/connection.tsx": { count: 1, reason: "a frame-level offline bar in the shell" },
  "src/components/shell/not-open.tsx": { count: 1, reason: "a frame-level clinic lifecycle strip in the shell" },
  "src/components/ui/states.tsx": { count: 1, reason: "BlockedState, itself a shared state primitive" },
};

function walkTsx(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walkTsx(p, out);
    else if (e.name.endsWith(".tsx")) out.push(p);
  }
  return out;
}

function findAdHocWarningBoxes() {
  const files = [...walkTsx("src/app/(app)"), ...walkTsx("src/components")].sort();
  const strLit = /"[^"\n]*"|`[^`\n]*`/g;
  const hasBg = /bg-warning-soft|bg-\[var\(--warning-soft\)\]/;
  const hasPad = /(?:^|[\s"`])(?:[a-z0-9:-]+:)?p(?:x|y|t|b)?-/;
  const byFile = new Map<string, number[]>();
  for (const f of files) {
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, idx) => {
      let m: RegExpExecArray | null;
      while ((m = strLit.exec(line)) !== null) {
        if (hasBg.test(m[0]) && hasPad.test(m[0])) {
          const list = byFile.get(f) ?? [];
          list.push(idx + 1);
          byFile.set(f, list);
        }
      }
    });
  }
  return byFile;
}

describe("one warning part (Notice)", () => {
  it("no ad-hoc yellow warning box exists outside the allow-list", () => {
    const found = findAdHocWarningBoxes();
    const extra: string[] = [];
    for (const [file, lines] of found) {
      const allowed = ALLOW[file];
      if (!allowed) {
        for (const l of lines) extra.push(`${file}:${l}`);
      } else if (lines.length > allowed.count) {
        extra.push(`${file} (${lines.length} > allowed ${allowed.count}: ${lines.join(", ")})`);
      }
    }
    expect(extra, 'Use <Notice tone="safety | todo | note"> instead of hand-written bg-warning-soft boxes').toEqual([]);
  });

  it("safety, todo, and note draw their word, icon, role, and pass id, aria-label, and data-slot", () => {
    const cases = [
      ["safety", "Keselamatan pasien", "border-warning/60", "bg-warning-soft", "text-foreground", "lucide-triangle-alert"],
      ["todo", "Perlu ditindak", "border-warning/25", "bg-warning-soft", "text-warning", "lucide-shield-alert"],
      ["note", "Perlu diketahui", "border-warning/25", "bg-warning-soft/40", "text-foreground", "lucide-info"],
    ] as const;
    for (const [tone, word, border, bg, text, icon] of cases) {
      const out = renderToStaticMarkup(h(Notice, {
        tone,
        id: `n-${tone}`,
        "aria-label": `Label ${tone}`,
        "data-slot": `slot-${tone}`,
        children: "Isi pesan",
      }));
      expect(out, tone).toContain(`data-tone="${tone}"`);
      expect(out, tone).toContain('role="note"');
      expect(out, tone).toContain(`id="n-${tone}"`);
      expect(out, tone).toContain(`aria-label="Label ${tone}"`);
      expect(out, tone).toContain(`data-slot="slot-${tone}"`);
      expect(out, tone).toContain(`role="img"`);
      expect(out, tone).toContain(`aria-label="${word}"`);
      expect(out, tone).toContain(border);
      expect(out, tone).toContain(bg);
      expect(out, tone).toContain(text);
      expect(out, tone).toContain(icon);
      expect(out, tone).toContain("flex-1");
    }
  });

  it("warning keeps its previous markup and role='status' while todo shares NOTICE_WARNING look", () => {
    const warn = renderToStaticMarkup(h(Notice, { tone: "warning", children: "Sesi dukungan" }));
    expect(warn).toContain('role="status"');
    expect(warn).toContain('data-tone="warning"');
    expect(warn).toContain('aria-hidden="true"');
    expect(warn).toContain("lucide-shield-alert");
    expect(warn).toContain("border-warning/25 bg-warning-soft text-warning");
  });
});
