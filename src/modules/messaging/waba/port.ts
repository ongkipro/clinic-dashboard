// The Meta Graph port for WABA onboarding (PR-27, TD-20, TD-24, TD-25, TD-27; T-089, DEC-101, DEC-374). Two adapters: the mock (mock.ts, recorded
// responses in fixtures.ts) for tests, local runs and every server without WHATSAPP_*, and Meta itself (live.ts) once those are set. The port never
// reaches SQL: the app calls it, seals the secrets and passes the recorded result to the definers.
export type OnboardingChannel = "cloud_api" | "bsp_fallback";
export type VerificationStatus = "unverified" | "pending" | "verified";
export type TokenKind = "business_integration_system_user" | "system_user" | "bsp_api_key";
export type DisplayNameStatus = "none" | "pending_review" | "approved" | "declined";
export type QualityRating = "unknown" | "green" | "yellow" | "red";

export type ExchangeResult = {
  accessToken: string; tokenKind: TokenKind; grantedScopes: string[]; metaWabaId: string; metaBusinessId: string;
  businessVerificationStatus: VerificationStatus; portfolioMessagingLimit: number;
};
export type RegisterResult = { registered: boolean; phoneNumberId: string; verifiedName: string; displayNameStatus: DisplayNameStatus;
  qualityRating: QualityRating };
export type WabaStatusResult = { businessVerificationStatus: VerificationStatus; portfolioMessagingLimit: number;
  numbers: Record<string, { displayNameStatus: DisplayNameStatus; qualityRating: QualityRating; verifiedName: string }> };

export interface WabaGraphPort {
  exchangeCode(i: { code: string; onboardingChannel: OnboardingChannel; bspProvider?: string | null }): Promise<ExchangeResult>;
  subscribeApp(i: { metaWabaId: string; accessToken: string }): Promise<{ subscribed: boolean }>;
  /** Before a number is stored: it stands in this WABA under this id and may be used this way; else a GraphRefusal. */
  checkNumber(i: { metaWabaId: string; phoneNumberId: string; phoneNumber: string; isCoexistence: boolean; accessToken: string }): Promise<void>;
  // The live adapter keeps the messages at rest in Indonesia (Meta local storage, region ID; q-privacy-1): the clinic's privacy page says so. It is
  // chosen before the registration; changing it later means registering the number again.
  registerNumber(i: { metaWabaId: string; phoneNumberId: string; phoneNumber: string; displayName: string; pin: string; isCoexistence: boolean;
    historySyncEnabled: boolean; accessToken: string }): Promise<RegisterResult>;
  fetchWabaStatus(i: { metaWabaId: string; phoneNumberIds: string[]; accessToken: string }): Promise<WabaStatusResult>;
}

/** Meta answered and the answer is no; `reason` is the name the console has words for. Any other error means: no usable answer. */
export class GraphRefusal extends Error {
  override name = "GraphRefusal";
  constructor(readonly reason: "waba_permission" | "waba_number_unknown" | "waba_storage" | "waba_app_number") {
    super(reason);
  }
}
