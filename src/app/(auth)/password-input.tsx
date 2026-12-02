"use client";
// Password field with the show/hide toggle, shared by every sign-in step that asks for the
// password (sign-in, authenticator enrolment, unlock) on both surfaces.
import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import s from "./auth.module.css";

export function PasswordInput({ placeholder, ...rest }: Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "className">) {
  const [show, setShow] = useState(false);
  return (
    <div className={s.inputWrap}>
      <input {...rest} type={show ? "text" : "password"} placeholder={placeholder} className={`${s.input} ${s.inputWithAction}`} />
      <button
        type="button"
        className={s.eyeBtn}
        onClick={() => setShow((v) => !v)}
        aria-label={show ? "Sembunyikan karakter" : "Tampilkan karakter"}
        aria-pressed={show}
      >
        {show ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
      </button>
    </div>
  );
}
