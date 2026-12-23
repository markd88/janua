import { Fragment, type ReactNode } from "react";

const colors = {
  tag: "text-blue-300",
  attribute: "text-amber-400",
  string: "text-green-300",
  punctuation: "text-violet-300",
};

/** Colours the script tag that the server writes, one attribute per line. Any other line stays as it is. */
export function HtmlCode({ code }: { code: string }) {
  const lines = code.split("\n");

  return (
    <code className="text-gray-200">
      {lines.map((line, index) => (
        <Fragment key={index}>
          {highlightLine(line)}
          {index < lines.length - 1 ? "\n" : null}
        </Fragment>
      ))}
    </code>
  );
}

function highlightLine(line: string): ReactNode {
  if (line === "<script") {
    return (
      <>
        <span className={colors.punctuation}>&lt;</span>
        <span className={colors.tag}>script</span>
      </>
    );
  }

  if (line === "></script>") {
    return (
      <>
        <span className={colors.punctuation}>&gt;&lt;/</span>
        <span className={colors.tag}>script</span>
        <span className={colors.punctuation}>&gt;</span>
      </>
    );
  }

  const attributeMatch = line.match(/^(\s*)([a-z-]+)(?:="([^"]*)")?$/);
  if (!attributeMatch) return line;

  const [, indent, name, value] = attributeMatch;
  return (
    <>
      {indent}
      <span className={colors.attribute}>{name}</span>
      {value !== undefined ? (
        <>
          <span className={colors.punctuation}>=</span>
          <span className={colors.string}>"{value}"</span>
        </>
      ) : null}
    </>
  );
}
