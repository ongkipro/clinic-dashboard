// A refusal of one spreadsheet row during a keyed import apply (GAP-07). A CommandError, so runCommand stores a domain refusal and
// the screens treat it as a known answer (the form's key rotates); rowNo is the spreadsheet row (0: the whole file).
import { CommandError, type ErrorCode } from "../../lib/command";

export class ImportRowError extends CommandError {
  constructor(code: ErrorCode, readonly rowNo: number, readonly reason?: string) {
    super(code);
  }
}

// Any refusal of the database writer for row `rowNo`: a CommandError keeps its code and reason; a constraint or bad value
// (SQLSTATE class 22 / 23) is invalid input. Anything else is not a known answer and propagates unchanged.
export function rowError(e: unknown, rowNo: number): unknown {
  if (e instanceof ImportRowError) return e;
  if (e instanceof CommandError) {
    const reason = (e as { reason?: string; detail?: string }).reason ?? (e as { detail?: string }).detail;
    return new ImportRowError(e.code, rowNo, reason);
  }
  const m = /^(ERR_[A-Z_]+):\s*(.*)$/.exec((e as { message?: string })?.message ?? "");
  if (m) return new ImportRowError(m[1] as ErrorCode, rowNo, m[2]);
  if (/^2[23]/.test((e as { code?: string })?.code ?? "")) return new ImportRowError("ERR_INVALID_INPUT", rowNo);
  return e;
}
