// A sweep over every role takes longer than the 15 minutes after which an idle session is locked (auth/policy.ts), so the roles that still wait
// open a page each time the sweep takes the next one. Their lock itself is tested in tests/ui/idle-lock.spec.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export async function keepAwake(base: string, states: string, waiting: readonly string[]): Promise<void> {
  await Promise.all(waiting.map(async (role) => {
    const { cookies } = JSON.parse(readFileSync(join(states, `${role}.json`), "utf8")) as { cookies: { name: string; value: string }[] };
    const r = await fetch(`${base}/saya`, { headers: { cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") } });
    await r.arrayBuffer();
  }));
}
