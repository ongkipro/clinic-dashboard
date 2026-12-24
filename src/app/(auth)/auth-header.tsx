// One header for every sign-in step on both surfaces (sign-in, second factor, enrolment,
// lock, invitation): the product mark, the title and one lead line. The product name the
// sign-in screens show lives here, in one place.
import { Flower2, Shield } from "lucide-react";
import { PRODUCT } from "../../lib/product";
import s from "./auth.module.css";

const BRAND = {
  app: { Icon: Flower2, name: PRODUCT },
  vendor: { Icon: Shield, name: `${PRODUCT} Konsol Pengelola` },
} as const;

export function AuthHeader({ surface = "app", title, lead }: { surface?: keyof typeof BRAND; title: string; lead?: React.ReactNode }) {
  const { Icon, name } = BRAND[surface];
  return (
    <div className={s.brandHead}>
      <span className={s.brandMark}>
        <Icon aria-hidden="true" strokeWidth={2} />
        {name}
      </span>
      <h1 className={s.title}>{title}</h1>
      {lead && <p className={s.lead}>{lead}</p>}
    </div>
  );
}
