// What stands beside a complaint until the patient is content (VF-2): the contact log with the day to call again, the photos, the treatment or product it is about.
// Everything here is already cut to the reader by complaint_followed (0494): without the content right there is no note, no answer and no batch.
import { ReadyText } from "../../../components/ui/ready-text";
import { ContactLinks } from "../jadwal/janji-view";
import { MessagePhoto } from "../pesan/photo";
import type { DetailData } from "./data";
import { ChatPhotoForm, ContactForm, More, PhotoForm, PhotoRemoveForm, SubjectForm } from "./followed-forms";
import { CHANNEL_LABEL, dayName, PHOTO_TAKERS, roleLabel, when } from "./labels";

type Ok = Extract<DetailData, { kind: "ok" }>;
const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const quiet = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const rows = "m-0 grid min-w-0 list-none divide-y divide-border p-0";

function said(c: Ok["followed"]["contacts"][number]) {
  if (c.channel === "rencana") return "Tanggal menghubungi lagi ditentukan";
  const how = CHANNEL_LABEL[c.channel];
  if (!c.reached) return `${how}: tidak terhubung`;
  return `${how}: ${c.better === "ya" ? "pasien sudah membaik" : c.better === "belum" ? "pasien belum membaik" : "terhubung"}`;
}

export function Contacts({ d }: { d: Ok }) {
  const { followed: f, task: t } = d;
  const open = t.state !== "resolved";
  return (
    <div className="@container grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {open && f.can_act && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ContactLinks contact={d.contact} patientId={t.patient_id} name={t.patient_name} />
        </div>
      )}
      {f.contacts.length === 0 ? <p className={quiet}>{open ? "Pasien belum dihubungi lagi sejak keluhan dilaporkan." : "Tidak ada kontak yang dicatat."}</p> : (
        <ol className={rows}>
          {f.contacts.map((c) => (
            <li key={c.id} className="grid min-w-0 gap-0.5 py-3 first:pt-0 last:pb-0">
              <span className="text-sm font-medium">{said(c)}</span>
              {c.note && <span className="text-sm [overflow-wrap:anywhere]">{c.note}</span>}
              <span className={muted}>{[when(c.at, d.tz), `${c.by_name} (${roleLabel(c.by_role)})`, c.next_on && `hubungi lagi ${dayName(c.next_on)}`].filter(Boolean).join(" · ")}</span>
            </li>
          ))}
        </ol>
      )}
      {open && f.can_act && (
        <>
          <More summary="Teks untuk pasien"><ReadyText name="Tanya kabar pasien" text={d.text} phone={d.contact.phone} note="Tidak terkirim sendiri. Isi keluhan tidak disebut." /></More>
          <ContactForm ctx={d.ctx} task={t.id} today={f.today} klinis={t.kind === "klinis"} />
        </>
      )}
    </div>
  );
}

export function Photos({ d }: { d: Ok }) {
  const { followed: f, task: t } = d;
  const add = t.state !== "resolved" && f.can_act;
  const take = add && PHOTO_TAKERS.has(d.role);
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {f.photo_count === 0 ? <p className={quiet}>Belum ada foto.</p> : f.photos.length < f.photo_count && (
        <p className={quiet}>{f.photo_reader ? "Sebagian foto tidak dibuka oleh peran Anda." : `Ada ${f.photo_count} foto. Foto klinis hanya dibuka oleh dokter, perawat, dan BC.`}</p>
      )}
      {f.photos.length > 0 && (
        <ol className={rows}>
          {f.photos.map((p, i) => (
            <li key={p.id} className="grid min-w-0 gap-2 py-3 first:pt-0 last:pb-0">
              <span className="text-sm font-medium">{`Foto ${i + 1}, ${p.area === "face" ? "wajah" : "tubuh"}`}</span>
              <span className={muted}>{`${when(p.at, d.tz)} · ${p.by_name}${p.from_chat ? " · dari pesan pasien" : ""}`}</span>
              <MessagePhoto id={p.id} label={`Foto keluhan ${i + 1}`} from="/keluhan/foto" />
              {f.can_act && (p.mine || d.role === "doctor" || d.role === "facility_head") && <PhotoRemoveForm ctx={d.ctx} task={t.id} photo={p.id} />}
            </li>
          ))}
        </ol>
      )}
      {(take || add && d.chat.length > 0) && !f.photo_consent && <p className={quiet}>Pasien belum memberi izin foto klinis, jadi foto belum bisa ditambahkan. Izinnya dicatat di Data Pasien.</p>}
      {take && f.photo_consent && <PhotoForm ctx={d.ctx} task={t.id} />}
      {add && f.photo_consent && d.chat.length > 0 && (
        <More summary={`Ambil dari pesan pasien (${d.chat.length})`}>
          <ul className={rows}>{d.chat.map((m) => <ChatPhotoForm key={m.id} ctx={d.ctx} task={t.id} id={m.id} label={`Foto ${when(m.at, d.tz)}`} />)}</ul>
        </More>
      )}
    </div>
  );
}

export function Subject({ d }: { d: Ok }) {
  const { followed: f, task: t } = d;
  const s = f.subject;
  const form = f.can_act && f.can_subject && (f.options.length > 0
    ? <SubjectForm ctx={d.ctx} task={t.id} options={f.options} now={s?.id ?? null} />
    : !s && <p className={quiet}>Tidak ada tindakan selesai atau produk yang diserahkan dalam 6 bulan terakhir.</p>);
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      {s && (
        <div className="grid min-w-0 gap-0.5">
          <span className="text-sm font-medium [overflow-wrap:anywhere]">{s.name}</span>
          <span className={muted}>{`${s.kind === "tindakan" ? "Tindakan" : "Produk"} · ${dayName(s.on)} · ${s.branch_name}`}</span>
          {s.batches.map((b) => <span key={b.id} className="text-sm [overflow-wrap:anywhere]">{`${b.item}: batch ${b.batch_no}, kedaluwarsa ${dayName(b.expiry)}`}</span>)}
        </div>
      )}
      {s && form ? <More summary="Ganti">{form}</More> : form}
    </div>
  );
}
