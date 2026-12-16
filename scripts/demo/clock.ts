// HYG-AUDIT-104, local presentation demo only: the libfaketime clock that lets the local seed write history on past dates through
// the application's own writers. The dedicated demo PostgreSQL container (postgres-faketime.Dockerfile) and the seed's Node child
// processes both preload libfaketime (MT) with FAKETIME_TIMESTAMP_FILE pointing at one file in the state directory, FAKETIME_NO_CACHE=1
// (every clock read rereads it) and DONT_FAKE_MONOTONIC=1 (timers and durations stay real).
//
// The file holds a relative offset in seconds ("-000008640000"): every process then reads real time plus the same offset, whatever
// its start time. It is fixed width and overwritten in place (never truncated, never renamed: the container sees the same inode
// through its bind mount), so no reader ever finds it empty. The clock only moves forward, and only between commands: PostgreSQL
// timeouts compare against the wall clock, so nothing may be in flight while it moves (the callers run every writer sequentially).
import { closeSync, openSync, readFileSync, writeSync } from "node:fs";

const WIDTH = 13; // sign + 12 digits: about 31,700 years either way

export function formatOffset(seconds: number): string {
  if (!Number.isFinite(seconds)) throw new Error("demo clock: the offset must be a finite number of seconds");
  const s = Math.trunc(seconds);
  return `${s < 0 ? "-" : "+"}${String(Math.abs(s)).padStart(WIDTH - 1, "0")}\n`;
}

export function parseOffset(text: string): number {
  const m = /^([+-])(\d{12})\n?$/.exec(text);
  if (!m) throw new Error("demo clock: the offset file is not a fixed-width relative offset");
  return (m[1] === "-" ? -1 : 1) * Number(m[2]);
}

// Creates (or rewrites in place) the offset file before any reader starts. 0644: the container's postgres user reads it through
// a read-only bind mount; it holds no secret.
export function initOffsetFile(file: string, seconds: number): void {
  const fd = openSync(file, "w", 0o644);
  try {
    writeSync(fd, formatOffset(seconds), 0);
  } finally {
    closeSync(fd);
  }
}

function writeInPlace(file: string, seconds: number): void {
  const fd = openSync(file, "r+");
  try {
    writeSync(fd, formatOffset(seconds), 0);
  } finally {
    closeSync(fd);
  }
}

// Real time inside a faked process: the parent passes its (real) epoch at spawn, and performance.now() counts monotonic (not faked)
// milliseconds since this process started, a few milliseconds after that spawn.
export function realClock(env: Record<string, string | undefined> = process.env): () => number {
  const epoch = Number(env.DEMO_REAL_EPOCH_MS);
  if (!Number.isFinite(epoch) || epoch <= 0) throw new Error("demo clock: DEMO_REAL_EPOCH_MS is required");
  return () => epoch + performance.now();
}

export class DemoClock {
  private offset: number;
  private readonly file: string;
  private readonly real: () => number;

  constructor(file: string, real: () => number) {
    this.file = file;
    this.real = real;
    this.offset = parseOffset(readFileSync(file, "utf8"));
  }

  // Refuses to run when this process does not actually read the offset (libfaketime not preloaded, or another file).
  assertFaked(): void {
    const drift = Date.now() - (this.real() + this.offset * 1000);
    if (Math.abs(drift) > 5_000) {
      throw new Error(`demo clock: this process does not follow the offset file (drift ${Math.round(drift / 1000)} s): is libfaketime preloaded?`);
    }
  }

  now(): Date {
    return new Date();
  }

  // Moves the fake clock to `target` (never backwards, never past real time).
  moveTo(target: Date): void {
    const t = target.getTime();
    const current = Date.now();
    if (t < current - 1_000) {
      throw new Error(`demo clock: refusing to move backwards (${new Date(current).toISOString()} -> ${target.toISOString()})`);
    }
    const next = Math.min(0, Math.floor((t - this.real()) / 1000));
    if (next < this.offset) return; // already there (the clock runs on by itself)
    writeInPlace(this.file, next);
    this.offset = next;
  }

  // Moves the clock to `target`, or leaves it where it is when it is already later (a planned time the work before it overran).
  advanceTo(target: Date): void {
    if (target.getTime() > Date.now()) this.moveTo(target);
  }

  // Real time, read from the monotonic clock (libfaketime leaves it alone).
  realNow(): Date {
    return new Date(this.real());
  }

  // Back to real time (offset 0); still forward-only.
  toRealTime(): void {
    if (this.offset !== 0) {
      writeInPlace(this.file, 0);
      this.offset = 0;
    }
  }
}
