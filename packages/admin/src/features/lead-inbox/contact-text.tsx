import { Fragment } from "react";

/** Where a line may end: after a space, before "@", and after a dot, dash or underscore, but not before a final ".com". */
const lineEnds = /(?<=\s)|(?=@)|(?<=[._-])(?=\p{L})(?!\p{L}+$)/u;

/** A phone number or an email address. If it does not fit on one line, it continues on the next without splitting a word. */
export function ContactText({ text }: { text: string }) {
  return (
    <span className="whitespace-nowrap">
      {text.split(lineEnds).map((part, index) => (
        <Fragment key={index}>
          {index > 0 ? <wbr className="whitespace-normal" /> : null}
          {part}
        </Fragment>
      ))}
    </span>
  );
}
