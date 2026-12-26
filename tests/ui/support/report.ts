// The report of a browser spec that only asks yes or no: each check is a flow of scripts/ui-judge.mjs, each console error of a watched page counts.
import { mkdirSync, writeFileSync } from "node:fs";

/** Messages of the development build alone: React says that it has no eval(), and it sees the caret-color a screenshot adds. */
export const devOnly = (text: string) => /caret-color|^eval\(\) is not supported in this environment/.test(text);

type Watched = { on(event: "console", f: (m: { type(): string; text(): string }) => void): unknown; on(event: "pageerror", f: (e: Error) => void): unknown };

export function reporter(out = process.argv[2]) {
  const flow: [string, unknown][] = [], consoleErrors: string[] = [];
  return {
    check(name: string, ok: boolean, detail: unknown = "") {
      flow.push([name, ok || { ok: false, detail }]);
      console.log(`${ok ? "OK  " : "BAD "} ${name}`, ok ? "" : JSON.stringify(detail));
    },
    watch<P extends object>(page: P): P {
      const p = page as Watched;
      p.on("console", (m) => { if (m.type() === "error" && !devOnly(m.text())) consoleErrors.push(m.text().slice(0, 300)); });
      p.on("pageerror", (e) => consoleErrors.push(String(e).slice(0, 300)));
      return page;
    },
    save() {
      const bad = flow.filter(([, ok]) => ok !== true).length;
      if (out) {
        mkdirSync(out, { recursive: true });
        writeFileSync(`${out}/report.json`, JSON.stringify({ layout: {}, flow, console: consoleErrors }, null, 2));
      }
      console.log(bad ? `${bad} BAD` : "all OK");
      if (bad) process.exitCode = 1;
    },
  };
}
