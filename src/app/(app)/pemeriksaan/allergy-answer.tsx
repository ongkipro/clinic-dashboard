// The words of a page for a patient without a recorded allergy: nobody asked, the patient does not know, or none (AU-clinical-3). Read on its own, so the
// page shows without it; until then, and when it cannot be read, it says what is certain: none is recorded.
import { cn } from "cn";
import { Suspense } from "react";
import { allergyAnswers } from "../../../modules/clinical/intake/intake";
import { noAllergySaid } from "./labels";
import { ownRead } from "./own-read";

const Said = ({ answer }: { answer?: string }) => (
  <p className={cn("m-0 text-sm [overflow-wrap:anywhere]", answer === "ask" || answer === "unknown" ? "text-warning" : "text-muted-foreground")}>{noAllergySaid(answer)}</p>
);
async function Read({ patient }: { patient: string }) {
  return <Said answer={(await ownRead("allergy-answer", (db) => allergyAnswers(db, [patient])))?.get(patient)} />;
}
export const AllergyAnswer = ({ patient }: { patient: string }) => <Suspense fallback={<Said />}><Read patient={patient} /></Suspense>;
