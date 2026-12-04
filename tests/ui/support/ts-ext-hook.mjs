// HYG-AUDIT-2 runner aid (in the repository since HYG-AUDIT-61; scripts/ui-run.sh loads it for every spec): lets `node --experimental-strip-types tests/ui/<x>.spec.ts` resolve extensionless relative
// imports (tests/ui/_select) by retrying with ".ts". Loaded with --import.
import { register } from "node:module";
register("data:text/javascript," + encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  try { return await next(spec, ctx); }
  catch (e) {
    if (e?.code === "ERR_MODULE_NOT_FOUND" && /^\\.\\.?\\//.test(spec) && !/\\.[cm]?[jt]s$/.test(spec)) return next(spec + ".ts", ctx);
    throw e;
  }
}`));
