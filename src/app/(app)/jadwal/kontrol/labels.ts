// Who opens Permintaan Kontrol: front office and Central CS (0238 control_request_list decides again).
export const READERS = ["fo_cashier", "central_cs"];
// Who plans and moves a free control (control_schedule, control_move, control_lines: 0258).
export const CONTROL_ROLES: readonly string[] = ["owner", "manager", "fo_cashier", "doctor"];
// Why a request stands in the list once more (0280).
export const AGAIN: Record<"cancelled" | "no_show", string> = { cancelled: "Janji sebelumnya dibatalkan", no_show: "Tidak datang ke janji sebelumnya" };
