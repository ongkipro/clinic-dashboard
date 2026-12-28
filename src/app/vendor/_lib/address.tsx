// A domain or an email address on a narrow card: it goes to the next line before a dot or the "@", not inside "klinik.i|d".
import { Fragment } from "react";

export const Address = ({ text }: { text: string }) => <>{text.split(/(?=[.@]\w)/).map((x, i) => <Fragment key={i}>{i > 0 && <wbr />}{x}</Fragment>)}</>;
