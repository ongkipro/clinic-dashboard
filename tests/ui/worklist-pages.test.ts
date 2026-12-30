// AU-growth-vendor-1 & wave 39 row 4: lists that others change refresh by themselves, hold while a dialog is open, and leave out pages with unsaved edits.
import { readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { layerOpen } from "../../src/components/ui/worklist-refresh";

const src = (p: string) => readFile(`src/app/(app)/${p}`, "utf8");
describe("pages that renew by themselves", () => {
  it("Pesan, an open conversation, Lead with Tindak Lanjut, and Ringkasan CS", async () => {
    for (const p of ["pesan/page.tsx", "pesan/[id]/thread.tsx", "lead/@daftar/page.tsx", "ringkasan/cs/body.tsx"]) expect((await src(p)).match(/<WorklistRefresh \/>/g), p).toHaveLength(1);
    expect(await src("lead/@daftar/page.tsx")).toMatch(/kampanye"\) return <Campaigns \/>;[\s\S]*<WorklistRefresh \/>/);
  });

  it("Jadwal lists carry one WorklistRefresh outside ListPage; Jadwal Praktik carries none", async () => {
    const pages = [
      "jadwal/online/page.tsx",
      "jadwal/permintaan-pasien/page.tsx",
      "jadwal/tunggu/page.tsx",
      "jadwal/kontrol/page.tsx",
      "jadwal/daftar/page.tsx",
      "jadwal/daftar/besok.tsx",
      "jadwal/page.tsx",
    ];
    for (const p of pages) expect((await src(p)).match(/<WorklistRefresh \/>/g), p).toHaveLength(1);
    expect((await src("jadwal-staf/page.tsx")).match(/WorklistRefresh/g)).toBeNull();

    const jadwal = await src("jadwal/page.tsx");
    const body = jadwal.slice(0, jadwal.indexOf("export default function Page"));
    const refreshAt = body.indexOf("<WorklistRefresh />");
    const lastList = body.lastIndexOf("<ListPage");
    const prevList = body.lastIndexOf("<ListPage", lastList - 1);
    expect(refreshAt).toBeGreaterThan(prevList);
    expect(refreshAt).toBeLessThan(lastList);
    expect(body.slice(lastList)).toContain("primaryAction=");
  });

  it("Persetujuan, Kasir and Ringkasan Cabang follow the day; a bill only while a request waits (wave 40)", async () => {
    for (const p of ["persetujuan/@daftar/page.tsx", "kasir/page.tsx"]) expect(await src(p), p).toMatch(/<>\n\s*<WorklistRefresh \/>\n\s*<ListPage /);
    for (const p of ["persetujuan/@daftar/page.tsx", "kasir/page.tsx", "ringkasan/cabang/body.tsx", "kasir/[invoiceId]/page.tsx"]) expect((await src(p)).match(/<WorklistRefresh \/>/g), p).toHaveLength(1);
    expect(await src("kasir/page.tsx")).toMatch(/d\.kind !== "ok"\) return <NotOkState[\s\S]*<WorklistRefresh \/>/);
    expect(await src("ringkasan/cabang/body.tsx")).toContain('r.state.kind === "ok" && <WorklistRefresh />');
    expect(await src("kasir/[invoiceId]/page.tsx")).toContain("{waits && <WorklistRefresh />}");
    // one place for the lists of Kasir, with and without work: a refresh drops nothing typed in them
    expect(await src("kasir/page.tsx")).toMatch(/\n\s*<FindPatient [^\n]*>\{lists\}<\/FindPatient>/);
    // a reason typed in the open request stays, and what was decided does not change
    expect(await src("persetujuan/[id]/page.tsx")).not.toContain("WorklistRefresh");
    expect(await src("persetujuan/@daftar/page.tsx")).toMatch(/"diputuskan"\) return <Decided[\s\S]*<WorklistRefresh \/>/);
  });

  it("layerOpen detects an open dialog or alertdialog, and a round asks it before and after the liveness request", async () => {
    const seen: string[] = [];
    expect(layerOpen({
      querySelector(sel: string) {
        seen.push(sel);
        return {} as Element;
      },
    })).toBe(true);
    expect(seen[0]).toContain('[role="dialog"]');
    expect(seen[0]).toContain('[role="alertdialog"]');
    expect(layerOpen({ querySelector: () => null })).toBe(false);
    expect(await readFile("src/components/ui/worklist-refresh.tsx", "utf8")).toMatch(/if \([^;]*asking \|\| locks\(\) \|\| layerOpen\(document\)\) return;[\s\S]*await reachable\(\)[\s\S]*!up \|\| locks\(\) \|\| layerOpen\(document\)\) return;/);
  });

  it("week view Event shows a.performerName under serviceName (wave 39 row 5)", async () => {
    const jadwal = await src("jadwal/page.tsx");
    const eventFn = /function Event\([\s\S]*?\n\}/.exec(jadwal)?.[0] ?? "";
    expect(eventFn).toContain("a.performerName");
  });

  it("no file under src/app contains the old button wording 'Catat Tidak Bisa' (wave 39 row 6)", () => {
    const files = readdirSync("src/app", { recursive: true, encoding: "utf8" }).filter((f) => /\.(tsx?|mdx?)$/.test(f));
    const hits = files.filter((f) => readFileSync(join("src/app", f), "utf8").includes("Catat Tidak Bisa"));
    expect(hits).toEqual([]);
  });
});
