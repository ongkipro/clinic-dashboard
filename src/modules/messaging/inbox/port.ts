// The Meta messaging port for the Pesan inbox (PR-28, TD-25; T-090, DEC-102). Only the mock adapter exists (mock.ts; DEC-082: no live Meta
// call). The app calls it, then records the result through the inbox definers; the port never reaches SQL.
export type TemplateCategory = "utility" | "marketing" | "authentication";

export type SendInput =
  | { kind: "text"; metaWabaId: string; phoneNumberId: string; to: string; body: string; accessToken: string }
  | { kind: "template"; metaWabaId: string; phoneNumberId: string; to: string; templateName: string; language: string; params: string[]; accessToken: string;
      /** An authentication template's copy-code button: params[0] (the code) is sent again as the button parameter (Meta requires both). */
      otpButton?: boolean };

export type RemoteTemplate = { name: string; language: string; category: TemplateCategory; status: "pending" | "approved" | "rejected"; body: string; paramCount: number };

// What a failed send means for the message: `refused` (Meta, or a check before the call, said no: final), `not_sent` (it surely never left, or Meta
// asked to wait: it may be tried again) or `unknown` (no readable answer: it may have been sent, so it is never sent again). An adapter's error
// carries it as `outcome`; an error without one counts as refused.
export type SendFailure = "refused" | "not_sent" | "unknown";
export const sendFailureOf = (e: unknown): SendFailure => {
  const o = (e as { outcome?: unknown } | null)?.outcome;
  return o === "not_sent" || o === "unknown" ? o : "refused";
};

export interface InboxPort {
  sendMessage(i: SendInput): Promise<{ providerMessageId: string }>;
  fetchTemplates(i: { metaWabaId: string; accessToken: string }): Promise<RemoteTemplate[]>;
}
