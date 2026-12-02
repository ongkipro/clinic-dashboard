// Terbitkan Versi Baru, keyed (HYG-AUDIT-22): consent_text_publish takes no key, so the form's key goes through runCommand around
// it. A retry or double submit with the same key replays the first version instead of publishing a second one (versions are
// permanent and patients consent against them); the same key with another text is ERR_IDEMPOTENCY_CONFLICT.
// The module's refusals (forbidden, invalid input, suspended tenant) leave no record, like the consent module's own keyed
// commands: they cross runCommand as a non-CommandError (which rolls the claim back) and are re-thrown as they were.
import "server-only";
import type pg from "pg";
import { runCommand } from "../../../lib/command";
import { type ConsentPurpose, publishConsentText } from "../../../modules/patients/consents/consents";

class Raised extends Error {
  constructor(readonly inner: unknown) {
    super("raised");
  }
}

export async function publishConsentTextKeyed(db: pg.ClientBase, key: string, i: { purpose: ConsentPurpose; body: string }) {
  try {
    const out = await runCommand(db, { command: "consent_text_publish", key, body: { purpose: i.purpose, body: i.body } }, async (c) => {
      try {
        return await publishConsentText(c, i);
      } catch (e) {
        throw new Raised(e);
      }
    });
    if (!out.ok) throw out.error; // unreachable: nothing inside throws a CommandError
    return { ...out.result, replayed: out.replayed };
  } catch (e) {
    throw e instanceof Raised ? e.inner : e;
  }
}
