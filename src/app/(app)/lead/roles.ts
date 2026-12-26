// Who opens /lead (leads_readable, 0107): Central CS, BC (her own and the free ones) and the manager work the leads, the owner reads, Marketing and the auditor read without names.
export const LEAD_READERS = new Set(["owner", "central_cs", "marketing", "auditor", "manager", "bc"]);
// Who may search leads by name or number (lead_page, 0577): the roles that see both.
export const SEARCHERS = new Set(["owner", "central_cs", "manager", "bc"]);
