// The text of a refusal as it is read out and signed: the parts come from the database (consent_refusal_parts, 0248), the chosen items and the reason
// from the form. procedure_refusal_capture builds the same text and compares its hash, so what is signed is what was shown. Plain: client and server.
export type RefusalParts = { head: string; foot: string; title: string; items: { plan_item_id: string; line: string }[] };
export function refusalText(p: RefusalParts, chosen: readonly string[], reason: string): string {
  const lines = p.items.filter((i) => chosen.includes(i.plan_item_id)).map((i) => i.line);
  return `${p.head}\n\n${p.title}\n\n${lines.join("\n")}\n\n${p.foot}\n\nAlasan: ${reason.trim()}`;
}
