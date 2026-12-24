// Saya › Ganti Cabang ends on the page the person came from: the step itself is never remembered (last-page.ts), and the server only follows an
// address the role has (switch-target.ts).
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetPage, lastPage, lastStaff, rememberPage } from "../../src/components/shell/last-page";
import { switchTarget } from "../../src/components/shell/switch-target";

afterEach(() => vi.unstubAllGlobals());
const at = (store: Map<string, string>, pathname: string, search = "", staff = "s1") => {
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  vi.stubGlobal("window", { location: { pathname, search } });
  rememberPage(staff);
};

describe("the page before Ganti Cabang", () => {
  it("is kept while the person chooses, and the branch in its address is dropped", () => {
    const store = new Map<string, string>();
    at(store, "/jadwal/terdampak", "?cabang=lama&sebab=x");
    at(store, "/saya/cabang");
    expect(lastPage()).toBe("/jadwal/terdampak?cabang=lama&sebab=x");
    expect(switchTarget("manager", lastPage())).toBe("/jadwal/terdampak?sebab=x");
  });
  it("is kept with the person it was drawn for, and signing out forgets it", () => {
    const store = new Map<string, string>();
    at(store, "/pasien", "?q=a%20b", "s2");
    expect([lastStaff(), lastPage()]).toEqual(["s2", "/pasien?q=a%20b"]);
    forgetPage();
    expect([lastStaff(), lastPage()]).toEqual(["", ""]);
  });
  it("is Saya for who came from there", () => {
    const store = new Map<string, string>();
    at(store, "/saya");
    at(store, "/saya/cabang");
    expect(switchTarget("manager", lastPage())).toBe("/saya");
  });
});
