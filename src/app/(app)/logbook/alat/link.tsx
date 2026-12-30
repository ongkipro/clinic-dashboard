// "Laporkan Alat Bermasalah" as a quiet link in the head of Ruang Tindakan and of one treatment (0367): its readers are the reporters.
import { TriangleAlert } from "lucide-react";

export const REPORT_DEVICE = { label: "Laporkan Alat Bermasalah", href: "/logbook/alat/lapor?dari=ruang", icon: <TriangleAlert aria-hidden="true" /> };
/** From one treatment: back to it afterwards, with the device it used filled in. */
export const reportDevice = (visit: string, device?: string) => ({ ...REPORT_DEVICE, href: `/logbook/alat/lapor?dari=${visit}${device ? `&alat=${device}` : ""}` });
