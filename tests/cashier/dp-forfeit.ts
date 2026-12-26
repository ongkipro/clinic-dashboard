// The DP terms start without a forfeit (0332). A test about a DP that becomes the clinic's first switches the other text on, as its owner would.
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { recordDepositLegal } from "../../src/modules/cashier/deposits/terms";

export const forfeitTerms = (db: pg.ClientBase) =>
  recordDepositLegal(db, randomUUID(), { kind: "approved", approvedOn: new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }), responsible: "Pemilik Sintetis", termsVersion: 2, forfeits: true, maxAmount: 1_000_000_000, lawyer: "Penasihat Sintetis", warned: true });
