#!/usr/bin/env node
// The judge (HYG-AUDIT-60, HYG-AUDIT-70, HYG-AUDIT-92): the one verdict of a browser run, called by scripts/ui-run.sh as
// `node scripts/ui-judge.mjs <evidence dir> <spec exit code>`. A layout entry is bad on overflowX, `under`, `touch.under`, unnamed
// or squeezed; `wide` is an intentional scroll. A flow is bad when its value is `false`, or an object or array with a member that
// is `false` (one level: a failure detail or a [check, detail] pair recorded in place of false, HYG-AUDIT-92); other values (URLs,
// counts, labels, lists of text, measurement objects such as `{hits, cookiePath}`) are recorded on purpose. The run FAILS (exit 1) when the spec exits non-zero, writes no report.json,
// records an error (a spec that caught its own exception and still exited 0), any bad flow, any bad layout, or a console error
// (`report.console` must be an array, empty; HYG-AUDIT-73); the last line says why. One message is the machine's, never the app's:
// net::ERR_NETWORK_CHANGED (Chrome ends its requests when a network interface comes or goes, e.g. a container starting). It is printed, not
// counted: a page that suffered from it fails its flow.
import fs from "node:fs";
const [out, rc] = process.argv.slice(2);
const p = out + "/report.json";
if (!fs.existsSync(p)) { console.log("spec exit", rc, "NO report.json (" + out + "/spec.log)"); console.log("verdict FAIL: no report.json"); process.exit(1); }
const r = JSON.parse(fs.readFileSync(p, "utf8")); const lay = r.layout ?? {}; const flow = Array.isArray(r.flow) ? r.flow : [];
const n = (s) => (Array.isArray(s) ? s.length : s ? 1 : 0);
const why = (v) => ["overflowX", "under", "unnamed", "squeezed"].filter((f) => n(v[f])).concat(n(v.touch?.under) ? ["touch"] : []);
const bad = Object.keys(lay).filter((k) => { const v = lay[k]; return v && typeof v === "object" && why(v).length > 0; });
const falseMember = (v) => v !== null && typeof v === "object" && Object.values(v).some((x) => x === false);
const ff = flow.filter((e) => !Array.isArray(e) || e[1] === false || falseMember(e[1])); // a malformed entry counts as a bad flow
console.log(`spec exit ${rc} | flows ${flow.length} layouts ${Object.keys(lay).length} | error ${JSON.stringify(r.error ?? null)} | console ${JSON.stringify(r.console ?? null)}`);
console.log("layout-bad", JSON.stringify(Object.fromEntries(bad.map((k) => { const v = lay[k];
  return [k, { why: why(v), under: v.under, touch: v.touch?.under, unnamedBy: v.unnamed ? v.unnamedBy : undefined, squeezed: n(v.squeezed) ? v.squeezed : undefined, overflowX: v.overflowX || undefined }]; }))));
console.log("flow-false", JSON.stringify(ff));
const con = r.console; // the spec's own filtered list (errors only; expected 401/403/404 prefetches excluded there)
const conOwn = Array.isArray(con) ? con.filter((c) => !/net::ERR_NETWORK_CHANGED/.test(typeof c === "string" ? c : JSON.stringify(c))) : [];
const conBad = !Array.isArray(con) ? "console not recorded" : conOwn.length ? `${conOwn.length} console error(s)` : "";
const fail = [rc !== "0" && `spec exit ${rc}`, r.error && "error", ff.length && `${ff.length} false flow(s)`, bad.length && `${bad.length} bad layout(s)`, conBad].filter(Boolean);
console.log(fail.length ? `verdict FAIL: ${fail.join(", ")}` : "verdict PASS");
process.exit(fail.length ? 1 : 0);
