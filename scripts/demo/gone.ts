// Six people who came in the first days of the demo clinic and never again (PF-6): the first names of Pasien yang Hilang. The clinic of the demo is eight weeks old, so its
// owner calls a patient lost after 21 days instead of 90; the nightly scan makes the first call, and after thirty days they may be called again.
import { changeSetting } from "../../src/modules/settings/settings.ts";
import { series, type timeline, visitSteps, type World, wib } from "./life.ts";

export const GONE = 6; // the last names of SYNTHETIC_PATIENTS in seed.ts
export function planGone(w: World, t: ReturnType<typeof timeline>) {
  const steps = visitSteps(w, series(4711)); // a series of its own: the plan of the other visits stays as it was
  const first = w.patients.length - GONE;
  t.plan(wib(w.day(-w.days), "08:05"), () => w.as(w.staff.OWN, async (db) => void (await changeSetting(db, { key: "SET-22", value: { kunjungan_kedua: 20, tidak_datang: 21 }, branchId: null, reason: "Pasien baru dihubungi lagi lebih awal selama klinik masih muda" }))));
  const came = [["SVC-FAC-GLOW", "glow"], ["SVC-FAC-ACNE"], ["SVC-FAC-HYDRA"], ["SVC-FAC-GLOW"], ["SVC-PEEL-BRIGHT", "peel"], ["SVC-FAC-ACNE"]] as [string, ("glow" | "peel")?][];
  came.forEach(([service, buys], k) => {
    const patient = first + k, branch = w.patients[patient].home;
    t.script(wib(w.day(-w.days + 1 + Math.floor(k / 2)), "13:25"), steps.full({ patient, branch, team: w.teams[branch === w.b1 ? 0 : 1], service, ...(buys ? { buys } : {}), tender: "transfer", room: 1 }));
  });
}
