// The process's configured object store (HYG-AUDIT-53): the client and the KEK ring when OBJECT_STORE_* is set, else null (the
// database stores). A partial configuration or a missing KEK throws: once an object store is asked for there is no silent
// fallback to the database.
import type { KekRing } from "../keys/envelope";
import { kekRing } from "../keys/runtime";
import { createObjectStore, type ObjectStore } from "./client";
import { objectStoreConfig } from "./config";

export type ConfiguredObjects = { os: ObjectStore; ring: KekRing };

let objects: ConfiguredObjects | null | undefined;
export function configuredObjects(): ConfiguredObjects | null {
  if (objects !== undefined) return objects;
  const cfg = objectStoreConfig();
  if (!cfg) return (objects = null);
  const ring = kekRing();
  if (!ring) throw new Error("object store configured without KEK_FILE");
  return (objects = { os: createObjectStore(cfg), ring });
}
// Tests only.
export function setConfiguredObjectsForTests(o: ConfiguredObjects | null | undefined): void {
  objects = o;
}
