import { CheckIcon } from "lucide-react";
import { useId, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { cn } from "../../lib/cn.js";

const linkStyle =
  "rounded-sm underline decoration-input underline-offset-3 outline-none hover:decoration-current focus-visible:ring-3 focus-visible:ring-ring/50";

/**
 * The `ref` of what holds the link of a title. If the link has the focus when the step is done and the link goes, the
 * title around it gets the focus. Otherwise a keyboard user would start again at the top of the page.
 */
function focusTitleOnRemoval(element: HTMLElement | null): () => void {
  const title = element?.parentElement;
  // React calls this just before it removes the element.
  return () => {
    if (element?.contains(document.activeElement)) title?.focus();
  };
}

/** One of the first steps. While it is open, its title leads to where it is done, and `children` say how. */
export function FirstStep({
  title,
  isDone,
  isOptional = false,
  page,
  href,
  result,
  children,
}: {
  title: string;
  isDone: boolean;
  isOptional?: boolean;
  /** The page of the Admin on which it is done. */
  page?: string;
  /** The address outside the Admin at which it is done, or that says how. It opens in a new tab. */
  href?: string;
  /** Shown once it is done. */
  result?: string;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <li aria-labelledby={titleId} className="flex min-w-0 gap-2.5">
      <span
        aria-hidden="true"
        className={cn(
          "mt-0.5 grid size-4.5 shrink-0 place-items-center rounded-full border",
          isDone ? "border-tag-green-line bg-tag-green-fill text-tag-green-text" : "border-input bg-card",
        )}
      >
        {isDone ? <CheckIcon className="size-3" /> : null}
      </span>
      <div className="grid min-w-0 flex-1 content-start gap-0.5">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span
            id={titleId}
            tabIndex={-1}
            className={cn(
              "rounded-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              isDone && "text-muted-foreground",
            )}
          >
            <StepTitle title={title} page={isDone ? undefined : page} href={isDone ? undefined : href} />
          </span>
          <span className={cn("text-xs", isDone ? "text-tag-green-text" : "text-muted-foreground")}>
            {isDone ? "Done" : "To do"}
          </span>
          {isOptional ? <span className="text-xs text-muted-foreground">Optional</span> : null}
        </div>
        {isDone ? null : <p className="text-[0.8125rem]/5 wrap-anywhere text-muted-foreground">{children}</p>}
        {isDone && result ? <p className="text-[0.8125rem]/5 wrap-anywhere text-muted-foreground">{result}</p> : null}
      </div>
    </li>
  );
}

function StepTitle({ title, page, href }: { title: string; page?: string; href?: string }) {
  if (!page && !href) return title;
  return (
    <span ref={focusTitleOnRemoval}>
      {page ? (
        <Link className={linkStyle} to={page}>
          {title}
        </Link>
      ) : (
        <a className={linkStyle} href={href} target="_blank" rel="noreferrer">
          {title}
        </a>
      )}
    </span>
  );
}
