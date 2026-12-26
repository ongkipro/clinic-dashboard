// The figures of Mutu Layanan without the database: the page, its print and the form in the browser use them (a client file that imports ./quality would pull the
// database layer into the browser and the build fails).
import type { Indicator, QualityResult } from "./quality";

/** The targets of the annex, in hundredths: 85%, 100%, 100% and an index of 76,61. */
export const TARGET: Record<Indicator, number> = { hand_hygiene: 8500, protective_equipment: 10000, identification: 10000, satisfaction: 7661 };
/** At least so many hand hygiene opportunities a month. */
export const HAND_MINIMUM = 200;
const factor = (i: Indicator) => (i === "satisfaction" ? 2500 : 10000); // the index is the mean value (1 to 4) times 25
/** In hundredths, rounded down, so a result just under the target never reads as the target. */
export const score = (r: Pick<QualityResult, "indicator" | "observed" | "met">) => Math.floor((r.met * factor(r.indicator)) / r.observed);
export const reached = (r: Pick<QualityResult, "indicator" | "observed" | "met">) => r.met * factor(r.indicator) >= TARGET[r.indicator] * r.observed;
/** Respondents the survey needs for so many patients (Krejcie and Morgan, 5% margin), as the annex asks. */
export const surveySize = (patients: number) => (patients < 1 ? 0 : Math.round((3.841 * patients * 0.25) / (0.0025 * (patients - 1) + 3.841 * 0.25)));
