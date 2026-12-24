// The icon at the right of a KPI card, by the card's id, and what the figure is about: the same figure has the same icon and the same colour
// on every page. A card whose id is not here has no icon. Decoration only: the label names the figure.
import { LayananSelesaiIcon, PiutangIcon, PrabayarIcon, UangMasukIcon } from "../art/figures";
import type { Subject } from "../../styles/tokens";
import type { TileIcon } from "../ui/tile";
import {
  Activity, Archive, BadgePercent, BookOpen, BadgeX, Ban, Boxes, Building2, CalendarCheck, CalendarClock, CalendarX, CircleCheck, CircleX, ClipboardCheck, ClipboardList,
  Clock, FileClock, FilePenLine, FileX, FlaskConical, Gift, HandCoins, HeartHandshake, Hourglass, IdCard, Inbox, Landmark, MailX, MessageCircle, MessageSquareWarning,
  PenLine,
  PackageCheck, PackageMinus, PackageOpen, PackageX, PhoneCall, Pill, ReceiptText, RotateCcw, Scale, Send, Settings2, ShieldAlert, Smile,
  Stethoscope, Thermometer, Timer, TriangleAlert, Truck, Undo2, UserPlus, UserRoundCheck, UserRoundX, Users, Wrench,
} from "lucide-react";

// Only these have a colour (DESIGN.md Subjects), so no page can have more than four coloured figures; `uang` is k1 of one shift. Every other
// figure is neutral: a colour that says nothing would weaken the four that do.
export const FIGURE_SUBJECT: Record<string, Subject> = { k1: "main", uang: "main", k2: "care", k4: "office", k5: "goods" };

export const KPI_ICON: Record<string, TileIcon> = {
  // KPI dictionary (owner, finance)
  k1: UangMasukIcon, k2: LayananSelesaiIcon, k3: ReceiptText, k4: PiutangIcon, k5: PrabayarIcon, k6: Archive, k9: ClipboardList, k10: Users, k20: ReceiptText, k17: HandCoins, k18: Boxes, refund: Undo2,
  // branch, today
  visits: Users, appointments: CalendarClock, arrived: UserRoundCheck, in_treatment: Stethoscope, waiting_payment: Hourglass, no_shows: UserRoundX,
  // shift
  uang: UangMasukIcon, jual: ReceiptText, datang: UserRoundCheck, "tidak-datang": UserRoundX, terbuka: ClipboardList,
  // leads
  "lead-baru": Inbox, k14: Timer, "k14-15": MessageCircle, "k14-median": Clock,
  "tahap-new": UserPlus, "tahap-contacted": PhoneCall, "tahap-booked": CalendarCheck, "tahap-arrived": UserRoundCheck, "tahap-converted": CircleCheck, "tahap-lost": CircleX,
  lama: CalendarX, dormant: CalendarX, survei: Smile,
  // clinical head
  keluhan: MessageSquareWarning, koreksi: FilePenLine, setuju: ClipboardCheck, kredensial: IdCard, satusehat: MailX, insiden: ShieldAlert, "tanpa-izin": BadgeX, "tanda-tangan": PenLine, alat: Wrench,
  // pharmacy, purchasing
  siapkan: Pill, serahkan: PackageCheck, pengembalian: RotateCcw, kedaluwarsa: CalendarClock, "vial-lewat": TriangleAlert, "vial-24": FlaskConical,
  penerimaan: Truck, recall: PackageX, karantina: Ban, transfer: Truck, hitungan: ClipboardCheck, suhu: Thermometer, "suhu-luar": Thermometer, minimum: PackageMinus, po: PackageOpen, utang: FileClock,
  // audit
  diskon: BadgePercent, batal: FileX, kas: Scale, stok: Boxes, "hapus-buku": Archive,
  // central admin, own room, beauty consultant
  cabang: Building2, hal: ClipboardCheck, tertunda: Settings2, owner: Send, jadwal: Activity, berikutnya: UserRoundCheck, janji: CalendarClock, komisi: HandCoins,
  pendampingan: Users, hubungi: PhoneCall, menunggu: Hourglass, "belum-memilih": ClipboardList, paket: HeartHandshake,
  // ledger pages, tax, petty cash, attribution, free treatments (keuangan/figures.tsx)
  laba: Scale, jurnal: ClipboardList, neraca: CircleCheck, bank: Landmark, buku: BookOpen, selisih: Scale, saldo: HandCoins, setor: Send, hitung: ClipboardCheck,
  pkp: IdCard, omzet: ReceiptText, ppn: BadgePercent, lead: Inbox, kunjungan: UserRoundCheck, konversi: CircleCheck, diajak: Users, "diajak-bayar": CircleCheck,
  jumlah: Gift, nilai: BadgePercent, dokter: Stethoscope,
};
