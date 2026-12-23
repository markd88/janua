import { useRef, useState } from "react";
import { Card } from "../../components/card.js";
import { Button } from "../../components/ui/button.js";
import { useToast } from "../../lib/toast.js";
import { HtmlCode } from "./html-code.js";
import { useEmbedCode } from "./use-embed-code.js";

export function InstallCard() {
  const showToast = useToast();
  const { data: embedCode, isPending } = useEmbedCode();
  const [hasCopyFailed, setHasCopyFailed] = useState(false);
  const codeBlock = useRef<HTMLPreElement>(null);

  async function copy(code: string): Promise<void> {
    try {
      // Browsers have no `clipboard` on a page without HTTPS, other than localhost. That throws here too.
      await navigator.clipboard.writeText(code);
      setHasCopyFailed(false);
      showToast("Install code copied");
    } catch {
      if (codeBlock.current) window.getSelection()?.selectAllChildren(codeBlock.current);
      setHasCopyFailed(true);
    }
  }

  return (
    <Card title="Install widget">
      <ol className="grid list-decimal gap-2 pl-5.5 text-muted-foreground marker:font-bold marker:text-primary">
        <li>Copy the install code.</li>
        <li>Paste it onto your website before the closing body tag.</li>
        <li>Publish your website changes.</li>
        <li>Open your website and test the chat widget.</li>
      </ol>
      {embedCode || isPending ? (
        <pre
          ref={codeBlock}
          className="overflow-x-auto rounded-2xl bg-foreground p-4.5 text-sm leading-normal text-slate-50"
        >
          {embedCode ? <HtmlCode code={embedCode} /> : <code>Loading widget install code...</code>}
        </pre>
      ) : null}
      {hasCopyFailed ? (
        <p role="alert" className="text-sm text-destructive">
          Your browser did not copy the code. It is selected now: press Ctrl+C, or ⌘C on a Mac.
        </p>
      ) : null}
      <Button
        className="justify-self-start"
        disabled={!embedCode}
        onClick={() => {
          if (embedCode) void copy(embedCode);
        }}
      >
        Copy install code
      </Button>
    </Card>
  );
}
