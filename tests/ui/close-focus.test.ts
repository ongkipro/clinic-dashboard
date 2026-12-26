// A choice in a list, then at once a press on the next field: the closing list must not take the focus back (found by tests/ui/idle-lock.spec.ts:
// the letters for Pekerjaan changed Status perkawinan). The browser half is that spec.
import { expect, it } from "vitest";
import { isElsewhere } from "../../src/components/ui/close-focus";

const el = (tabindex: string | null = null, inside: unknown[] = []) => ({ getAttribute: () => tabindex, contains: (x: unknown) => inside.includes(x) }) as unknown as Element;
const html = el(), body = Object.assign(el(), { parentElement: html }) as Element;

it("a field the person has moved to keeps the focus", () => {
  expect(isElsewhere(el(), el(), body)).toBe(true);
});
it("a focus that was lost with the list goes back to its button", () => {
  const option = el("0");
  for (const [active, content] of [[null, el()], [body, el()], [html, el()], [option, el(null, [option])], [el("-1"), el()]] as const) expect(isElsewhere(active, content, body)).toBe(false);
});
