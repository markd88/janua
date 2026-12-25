import { useId, type ReactNode } from "react";
import { Card } from "../../components/card.js";
import { buttonVariants } from "../../components/ui/button-variants.js";

const GUIDE_ADDRESS = "https://github.com/markd88/janua/blob/main/docs/backup-and-restore.md";

/** Downloads the database, and says what is in the file and how to put it back. */
export function BackupPage() {
  return (
    <Card title="Backup">
      <div className="grid max-w-2xl min-w-0 grid-cols-1 gap-6">
        <div className="grid grid-cols-1 gap-3">
          <p>
            A backup is one file with everything that Janua has stored: your leads, the conversations, your business
            knowledge and the settings you made here in the Admin. Download one regularly, and before every upgrade.
          </p>
          {/* A link, as for the export of the leads: the browser sends the session cookie and saves the file. */}
          <a className={buttonVariants({ className: "justify-self-start" })} href="/api/admin/backup" download>
            Download backup
          </a>
          <p className="text-sm text-muted-foreground">
            The download starts when the copy is complete, and the chat on your website goes on meanwhile. Only one
            backup can be made at a time. A download that you pause counts too, until you cancel it or it ends by itself
            after about 5 minutes. If your browser reports that a download failed, start it again. If it fails again
            after 5 minutes, the server's disk may be full.
          </p>
        </div>
        <Section title="Keep the file as safe as a password">
          <p>The file is not encrypted, so anyone who gets it can read it. It holds secrets:</p>
          <ul className="grid list-disc gap-1 pl-5.5 marker:text-hint">
            <li>your visitors' names, contact details and messages</li>
            <li>the address that new leads are sent to, with which others could post to your channel</li>
            <li>the Admin's sign-in data: your password, only as a hash, and who is signed in</li>
          </ul>
        </Section>
        <Section title="What is not in the file">
          <p>
            The settings on the server: the file <code>.env</code> and the folder <code>config</code>, with your model
            provider, its key and the Admin password. Keep a copy of them too.
          </p>
        </Section>
        <Section title="Restore a backup">
          <p>
            This is done on the server, not here. What Janua has stored since the backup is then no longer there. In
            short:
          </p>
          <ol className="grid list-decimal gap-1 pl-5.5 marker:text-hint">
            <li>Stop Janua.</li>
            <li>
              Move <code>janua.db</code>, <code>janua.db-wal</code> and <code>janua.db-shm</code> out of the folder{" "}
              <code>data</code>. The last two are not always there.
            </li>
            <li>
              Put the backup in their place, with the name <code>janua.db</code>.
            </li>
            <li>Start Janua, with the same version as before or a newer one.</li>
          </ol>
          <p>
            The commands are in the{" "}
            <a className="text-foreground underline" href={GUIDE_ADDRESS} target="_blank" rel="noreferrer">
              backup and restore guide
            </a>
            .
          </p>
        </Section>
      </div>
    </Card>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="grid min-w-0 grid-cols-1 gap-2 text-muted-foreground">
      <h3 id={titleId} className="text-base font-semibold tracking-tight text-foreground">
        {title}
      </h3>
      {children}
    </section>
  );
}
