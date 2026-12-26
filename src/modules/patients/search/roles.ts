// The roles that may search patients (patient_search 0067, patient_search_invoice 0202, 19 PR-76). A plain module: the shell reads it in the browser;
// the database decides.
export const PATIENT_SEARCHERS: readonly string[] = ["owner", "admin_pusat", "manager", "facility_head", "records_officer", "fo_cashier", "central_cs", "bc", "doctor", "nurse",
  "therapist", "pharmacist", "finance"];
