export type Call = { number: string; room: string; at: number };
export const newCalls = (calls: readonly Call[], after: number): Call[] =>
  calls.filter((c) => c.at > after).sort((a, b) => a.at - b.at);
