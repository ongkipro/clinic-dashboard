"use client";
// Password field with the show/hide toggle, shared by every sign-in step that asks for the
// password (sign-in, authenticator enrolment, unlock) on both surfaces.
import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import s from "./auth.module.css";

export function PasswordInput({ placeholder, onShow, ...rest }: Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "className"> & { ref?: React.Ref<HTMLInputElement>; onShow?: (shown: boolean) => void }) {
  const [show, setShow] = useState(false);
  // Follows the keys only, not the focus: a line that went away as the button is pressed would move the button from under the pointer.
  const [caps, setCaps] = useState(false);
  const look = (e: React.KeyboardEvent) => setCaps(e.getModifierState("CapsLock"));
  const toggle = () => {
    const next = !show;
    setShow(next);
    onShow?.(next);
  };
  return (
    <>
      <div className={s.inputWrap}>
        <input {...rest} type={show ? "text" : "password"} placeholder={placeholder} className={`${s.input} ${s.inputWithAction}`} onKeyDown={look} onKeyUp={look} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
        <button
          type="button"
          className={s.eyeBtn}
          onClick={toggle}
          // Safari takes the focus from the field and gives it to nobody: where a drawing listens, a field in use keeps it, and a phone its keyboard.
          onMouseDown={onShow && ((e) => {
            if (e.currentTarget.parentElement?.querySelector("input") === document.activeElement) e.preventDefault();
          })}
          aria-label={show ? "Sembunyikan karakter" : "Tampilkan karakter"}
          aria-pressed={show}
        >
          {show ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
        </button>
      </div>
      <p className={caps ? s.caps : s.srOnly} role="status">
        {caps && "Caps Lock menyala. Kata sandi membedakan huruf besar dan kecil."}
      </p>
    </>
  );
}
