import { Fragment } from "react";

/**
 * Where a line may end: after a space, before "@", and after a dot, dash or underscore that a letter follows. Not before
 * a final ".com", unless the name in front of it is so long that both may not fit on one line.
 */
const lineEnds = /(?<=\s)|(?=@)|(?<=[._-])(?=\p{L})(?!\p{L}+$)|(?<=[^\s.@]{20})(?=\.\p{L}+$)/u;

/** A phone number or an email address that continues on the next line at a sensible place if it does not fit on one. */
export function ContactText({ text }: { text: string }) {
  return text.split(lineEnds).map((part, index) => (
    <Fragment key={index}>
      {index > 0 ? <wbr className="whitespace-normal" /> : null}
      {part}
    </Fragment>
  ));
}
