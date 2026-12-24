import type { StopCause } from "../../../modules/cashier/deposits/outcomes";
export const STOP_LABEL: Record<StopCause, string> = { clinic: "Kendala klinik", doctor: "Keputusan dokter", declined: "Pasien tidak jadi setelah penjelasan" };
