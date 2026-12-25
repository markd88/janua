# Security

## Which versions get fixes

Only the latest version. A fix comes as a new version: see [Upgrading](./docs/upgrading.md).

## Report a vulnerability

Do not describe it in a public issue.

1. Open the [Security tab](https://github.com/markd88/janua/security) of the repository. If it offers **Report a vulnerability**, use that. Only you and the maintainers see the report.
2. If there is no such button, [open an issue](https://github.com/markd88/janua/issues/new) that only asks for a private way to talk. Leave out all details, also which part of Janua it is about.

What helps in a report:

- the version, from the foot of the sidebar in the Admin
- how you run Janua: Docker Compose or something else, and behind which proxy
- the steps that show the problem, and what someone could do with it

Take out passwords, keys, webhook addresses and real visitors' details first.

## What counts

Above all, a way for someone who should not to get at one of these:

- **The database and its backups.** They hold visitors' contact details and messages, the address that leads are sent to, and the Admin's sign-in data.
- **The Admin and its API**, without the password or the API key.
- **The webhook address** for new leads, for example in a log, an error or an answer of the API. Whoever has it can post to your channel.
- **The server's network**, through the websites that Janua reads or the address that it sends leads to.
- **The page that the widget is on**, for example with a script in an answer or in a visitor's text.

These are known, and described in [Going live](./docs/going-live.md):

- The site token in the widget's code is public, and anyone can send chat requests with it.
- The limits slow abuse down but [do not stop it](./docs/going-live.md#what-the-limits-do-not-stop).
- A new installation has a default password until you set your own.
