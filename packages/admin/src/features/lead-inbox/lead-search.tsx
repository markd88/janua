import { SearchIcon, XIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState, type RefObject } from "react";
import { Button } from "../../components/ui/button.js";
import { Input } from "../../components/ui/input.js";
import { toSearch } from "./lead-view.js";

const TYPING_PAUSE_MS = 300;

/** The search field. `onSearch` is called with what to search for once the merchant stops typing. */
export function LeadSearch({
  q,
  inputRef,
  onSearch,
}: {
  /** The search in effect. When something else changes it, such as the Back button, the field follows. */
  q: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onSearch: (q: string) => void;
}) {
  const [text, setText] = useState(q);
  const [lastQ, setLastQ] = useState(q);
  if (q !== lastQ) {
    setLastQ(q);
    // Otherwise the field holds something newer: what was just searched for, or what has been typed since.
    if (toSearch(text) === lastQ) setText(q);
  }

  const typedQ = toSearch(text);
  const search = useEffectEvent(() => onSearch(typedQ));
  useEffect(() => {
    if (typedQ === q) return;
    const timer = window.setTimeout(search, TYPING_PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [typedQ, q]);

  function clear(): void {
    setText("");
    onSearch("");
    inputRef.current?.focus();
  }

  return (
    <div className="relative w-64 max-w-full">
      <SearchIcon
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-hint"
      />
      <Input
        ref={inputRef}
        aria-label="Search leads"
        placeholder="Search leads"
        autoComplete="off"
        className="h-9 px-9"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {text ? (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Clear search"
          className="absolute top-1/2 right-1 size-7 -translate-y-1/2"
          onClick={clear}
        >
          <XIcon aria-hidden="true" className="size-4" />
        </Button>
      ) : null}
    </div>
  );
}
