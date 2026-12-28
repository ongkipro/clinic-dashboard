// The product mark above the card of a full-screen state, as on the sign-in screens.
import { Shield } from "lucide-react";
import { PRODUCT } from "../../../lib/product";
import s from "./console.module.css";

export function ScreenBrand() {
  return (
    <p className={s.eyebrow}>
      <Shield aria-hidden="true" />
      {PRODUCT} <span aria-hidden="true">·</span> <span>Konsol Pengelola</span>
    </p>
  );
}
