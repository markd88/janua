<h1 align="left">Janua</h1>

<p align="center">
  <strong>24/7 self-hosted AI lead capture for your website</strong>
</p>

<p align="center">
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-blue.svg"></a>
</p>

<a href="https://github.com/markd88/janua#top" title="Back to the top to star this repository">
  <img src="./assets/github-readme-star-cta.svg" width="100%" alt="Help grow the Janua community. Star this repo.">
</a>

## Introduction

Janua helps small businesses turn website visitors into leads they can actually call back. It gives visitors quick answers, asks for contact info when someone wants pricing, booking, or follow-up, and keeps the full conversation ready for review.

Janua is designed around the full lead-capture loop:

- **Answer with approved business knowledge:** Use business basics, FAQ, your website and pasted text instead of inventing facts.
- **Show where an answer came from:** Visitors get links to the pages of your website an answer was based on.
- **Detect buying intent:** Ask for contact details when visitors want pricing, booking, or follow-up.
- **Hand off to a simple Admin:** Review lead status, contact fields, and the full conversation transcript. Filter, search, export and delete leads.
- **Hear about new leads:** Get a message in Slack or Discord for each lead, or send it to your own webhook.
- **Embed on any website:** Copy a lightweight widget snippet from the Admin and paste it into your site.
- **Make it look like your website:** Set the colour, greeting, suggested questions and lead form in the Admin, with a live preview.
- **Stay self-hosted by default:** Keep customer conversations and lead data under your control.

## Demo

[![Watch the Janua demo](./assets/janua-demo-poster.jpg)](./assets/janua-demo.mp4)

[Watch the demo video](./assets/janua-demo.mp4)

## Why Janua

Many established chat and support products can be configured to capture leads. Janua takes a different approach: the website-to-lead flow is the default product, not an extra workflow to set up.

Janua is for businesses that want a website chat assistant that answers common questions, notices when someone is ready to talk, asks for contact details, and keeps the full conversation in one simple lead inbox.

| Category                   | Examples                                | Usually Chosen For                                               | Janua's Focus                                                                                                        |
| -------------------------- | --------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Live chat tools            | Crisp, Tidio                            | A shared place to talk with visitors and customers               | Janua keeps the default flow centered on answering questions, collecting contact details, and saving leads for later |
| Customer support platforms | Zendesk, Intercom                       | Tickets, help centers, automation, and team support workflows    | Janua is narrower: it focuses on first-time website visitors who may become leads                                    |
| Sales chat and CRM tools   | Drift, HubSpot Chat                     | Sales routing, meetings, pipelines, and CRM follow-up            | Janua is lighter: it gives small teams a lead inbox before they adopt a larger sales stack                           |
| Website Q&A bots           | Chatbase, SiteGPT, CustomGPT-style bots | A bot that answers questions from your website or knowledge base | Janua treats answers as part of one default lead flow: useful answer, contact details, and conversation history      |
| Contact forms              | Website forms, Typeform, custom forms   | You want a simple way for ready-to-buy visitors to reach out     | Janua gives unsure visitors a conversation before asking them to leave their details                                 |

## Quick Start

### Ask AI To Set Up

Paste this into Gemini, Claude, Codex, or another coding agent:

```text
Please clone Janua from https://github.com/markd88/janua.git, cd into the cloned folder, run ./scripts/quickstart.sh, and help me complete the interactive setup by following the script prompts.
```

### Set Up Yourself

From a checked-out repo:

```bash
./scripts/quickstart.sh
```

It pulls the published image. If that fails, it starts the release that is already on your machine, or builds Janua from the source in the folder. With `--build` it always builds, which a fork needs.

Open Admin:

```text
http://localhost:3000/admin
```

Try the demo chat:

```text
http://localhost:3000/demo
```

The default Admin password is `admin-key`. Change it before anyone else can reach your server: see [Before You Go Live](#before-you-go-live).

Use Janua:

1. Sign in with the Admin password.
2. Open `Business Knowledge` and add business basics plus FAQ. You can also [add your website](#teach-the-assistant-from-your-website).
3. Open `Website Widget`, [make the widget look like your website](#customize-the-widget) and copy the embed snippet.
4. Paste the snippet into your website.
5. Ask a test question, submit the lead form, and confirm the lead appears in `Lead Inbox`.

## Teach The Assistant From Your Website

The assistant can answer from your own pages and texts, so you do not have to write every answer as an FAQ. The model is given the text of the pages as reference, so only add sites that you control.

In Admin, open `Business Knowledge` and find `Sources`:

- **Add website:** enter one address. Janua reads the site in the background, and the list shows the progress.
- **Add text:** enter a title and the text, up to 30,000 characters.

Then ask a question about that content in the demo chat.

What Janua reads from a website:

- The pages in `sitemap.xml`. Without a sitemap, the pages that links from your start page lead to, up to four links away.
- Only pages on the same host, at or under the address you entered. For `https://example.com/help`, that is `/help` and the pages below it.
- Only what `robots.txt` allows to the user agent `JanuaBot`.
- Up to 50 pages per website. Set `JANUA_CRAWL_MAX_PAGES` to change this, up to 500.

What it does not read:

- Files that are not web pages, such as PDFs.
- Text that a page shows only after running JavaScript. A page with almost no other text is skipped, and the source lists it in its warnings.
- Pages behind a sign-in.
- Menus, headers, footers, sidebars and forms.
- Anything outside the `<main>` element, when a page has one, or else outside its `<article>` elements.

Janua does not read a website again by itself. After you change your site, click `Re-crawl`.

Janua refuses websites on private and local addresses, such as `localhost` or `192.168.1.10`, so that nobody can use it to look into the network that the server is in. If your own website is on such an address, set `JANUA_CRAWL_ALLOW_PRIVATE_NETWORK=true`.

How answers use this content:

- Janua searches it by the words of a question and, with Ollama or OpenAI, also by its meaning: see [Configuration](#configuration). The `fake` provider searches by words only.
- FAQs still work, and they come first in what the assistant is given.
- While your business information is still the demo one, a source with content makes answers leave out the demo details and the unchanged demo FAQ. Fill in your own under `Business Knowledge`.
- Under an answer, the widget links up to three website pages that the answer was based on: pages the model was given because they match the question. A page that only shares one word with a longer question is not linked. Text sources and FAQs have no link. Add `data-sources="off"` to the widget's script tag to hide the links.

Limits:

- A source holds up to 2,000 passages (pieces of up to 1,200 characters), and all sources together up to 10,000.
- Of one website, Janua keeps at most 20 million characters of text, which only a very large one has. The source then has a warning.
- Reading a very large website can take several hundred MB of memory for a while. The chat goes on meanwhile.
- English only. Other languages, especially Chinese, Japanese and Korean, are found poorly by words.

## Change How The Assistant Behaves

In Admin, open `Assistant`. You can set:

- **Daily limit:** how many messages the assistant answers on a day, 500 unless you change it. After that, visitors are asked for their contact details and see the lead form, until the count starts again at 00:00 UTC. A visitor who has already sent the form sees only the text. The page shows how many were answered today. Leave the field empty for no limit. See also [what the limit does not stop](#before-you-go-live).
- **Words that bring up the lead form:** up to 50. The form also appears when the assistant sees that a visitor wants to be contacted.
- **Prompts:** the five texts that tell the assistant who it is, what it must not make up, and when to ask for contact details. Janua replaces placeholders such as `{{business_name}}`. `Reset to default` brings back the original text of a prompt.

Changes apply from the next message on, after you click `Save`. One exception: a visitor who was refused at the daily limit and repeats the same message within 30 seconds is refused again, also if you have raised the limit. What the assistant knows about your business is not here but in `Business Knowledge`.

## Add Janua To Your Website

The Admin `Website Widget` page shows the final snippet. It looks like this:

```html
<script src="https://janua.example.com/api/widget.js" data-token="your-public-site-token" defer></script>
```

`data-token` is a public site identifier, not an Admin secret. The widget infers its API base URL from the script `src`; set `data-base-url` only for custom proxy deployments. Add `data-branding="off"` to hide the "Powered by Janua" line under the chat.

### Customize The Widget

In Admin, open `Website Widget`. You can set:

- **Appearance:** the brand colour, the side of the page, and a light, dark or automatic theme. Text on your colour is white or dark, whichever is easier to read.
- **First message:** the greeting, and up to four suggested questions that a visitor can click instead of typing.
- **Lead form:** whether it asks for email, phone and company, and which of them are required. It always asks for a name, and for at least one of email and phone.
- **Footer:** the "Powered by Janua" line, and the links to the pages an answer was based on.

The title of the chat is the business name from `Business Knowledge`, or "Chat with us" until you have changed the demo one. The preview is the real widget and shows each change before you save it. Its answers are not real: to test those, use the demo chat.

Saved settings apply the next time a page with the widget loads. You do not have to paste the snippet again. `data-branding="off"` and `data-sources="off"` in the snippet still hide the line and the links, whatever the settings say.

## Get Told About New Leads

Janua can send each lead to Slack, to Discord or to another service. You need one address, a webhook URL. Treat it as a secret: whoever has it can post to your channel.

1. Get the address.
   - **Slack:** create a Slack app, turn on `Incoming Webhooks` in its settings, add a webhook for a channel and copy its URL. It starts with `https://hooks.slack.com/`.
   - **Discord:** open `Server Settings` → `Integrations` → `Webhooks` → `New Webhook`, choose the channel and click `Copy Webhook URL`.
2. In Admin, open `Lead Inbox`, click `Notifications`, paste the address and click `Save address`.
3. Click `Send a test`.

A new address is used at once, without a restart. Janua does not show the address again after you save it, only enough to recognise it. `Remove` in the same dialog stops the messages.

The message has the visitor's name, the email, phone and company they gave, a link to the Admin, and what they wrote, up to 1,000 characters. The link starts with `JANUA_PUBLIC_BASE_URL`. A visitor's text cannot mention anyone in your channel, and links in it get no preview.

Janua sends a lead again when the same visitor changes it by submitting the form a second time. If a message cannot be delivered, the lead is still saved, and `Lead Inbox` shows the reason under it. When the receiver is down, Janua tries again by itself, five times in all over about 36 minutes. When the receiver refuses the message, for example because the address is wrong, the notification fails at once. A failed one has a `Send again` button.

Rarely, the same lead arrives twice, for example after a crash of Janua.

The formats follow the documentation of Slack and Discord; the project's own tests do not send anything to the real services.

### Want Email?

Janua does not send email itself. An automation service that can receive a webhook and send an email can do it, for example Zapier, Make or n8n:

1. In that service, create a workflow that starts when a webhook receives a `POST` request with JSON, and copy the address it gives you.
2. In Admin, open `Lead Inbox`, click `Notifications`, paste the address and click `Save address`.
3. Submit the lead form in the demo chat, so that the service sees which fields there are. `Send a test` works too, but its lead has no contact details.
4. Add a step that sends you an email with the fields you want.

Janua has one address for leads, so they then go to that service instead of Slack or Discord. It gets JSON, as does every address that is not Slack's or Discord's:

```json
{
  "event": "lead.captured",
  "occurredAt": "2026-01-01T09:00:00.000Z",
  "lead": {
    "id": "0b0f3c1e-5a4e-4f0e-9a53-0c4a4c1f7d11",
    "conversationId": "c2a7e0d4-8d0b-4f0c-8a39-5b1f6f0e2b90",
    "name": "Ada Park",
    "email": "ada@example.com",
    "phone": "+1 555 0100",
    "company": "Park Studio",
    "message": "Can someone call me?",
    "source": "janua-widget",
    "status": "new",
    "createdAt": "2026-01-01T09:00:00.000Z"
  }
}
```

`email`, `phone` and `company` are missing when the visitor did not give them. A test also has `"test": true`. For a service on your own machine or network, see [Configuration](#configuration).

## Work Through Your Leads

`Lead Inbox` in the Admin has every lead, and the sidebar shows how many are new.

- **Filter, search and sort:** by status, by part of a name, email, phone number or company, and by name, date or status.
- **Export CSV:** downloads all leads that the filter and the search show, not only the page on screen. The file opens in Excel, Numbers and Google Sheets.
- **Delete:** removes one lead for good, after asking. Its conversation is kept until it expires.

In the export, a value that starts with `=`, `+`, `-` or `@` gets an apostrophe in front, so that a spreadsheet cannot run what a visitor typed as a formula. A phone number written with a `+`, such as `+1 555 0100`, is left as the visitor wrote it. If you open the file in a spreadsheet, such a number can lose its `+` or show as a sum: import the Phone column as text.

## Back Up And Restore

In Admin, open `Backup` and click `Download backup`. You get one file with your leads, conversations, business knowledge and the settings from the Admin. It does not have `.env` and `config/agent-config.json`, so keep a copy of them too.

The database and its backups hold secrets: your visitors' details, the address that leads are sent to, and the Admin's sign-in data. Keep them as safe as `.env`.

[Backup and restore](./docs/backup-and-restore.md) says how to put a backup back, and how to make one without the Admin.

## Before You Go Live

Before exposing Janua publicly:

- Change the default Admin password with `JANUA_ADMIN_PASSWORD`, `JANUA_ADMIN_PASSWORD_HASH`, or `admin.password` in `config/agent-config.json`. This signs everyone out at the next start.
- If scripts need the Admin API, set `JANUA_ADMIN_API_KEY` to a long random value, for example from `openssl rand -hex 32`. It gives the same access as the password. Without a key, only signing in with the password works.
- Set `JANUA_PUBLIC_BASE_URL` to the public URL where Janua is hosted. With an `https` URL, browsers send the Admin session cookie only over HTTPS.
- Serve Janua over HTTPS through a reverse proxy: see [Running behind a reverse proxy](#running-behind-a-reverse-proxy). Unless `JANUA_PUBLIC_BASE_URL` is an `https` URL, the Admin also works over plain HTTP, but then the password and visitors' messages travel unencrypted. With an `https` URL, signing in at a plain HTTP address does not work, because the browser drops the `Secure` cookie. Most browsers make an exception for `localhost` and `127.0.0.1`.
- Keep Ollama private: its API has no authentication, so Docker Compose publishes port 11434 only on `127.0.0.1`.
- Set `JANUA_ALLOWED_ORIGINS` to the website origins that are allowed to use the widget.
- Keep rate limiting on, especially for public chat requests.
- Set the [daily limit of answers](#change-how-the-assistant-behaves) in Admin under `Assistant` to suit a busy day, and a spending limit with your model provider if it bills you.
- [Back up](#back-up-and-restore) regularly and before every upgrade, and read the [changelog](./CHANGELOG.md) before you upgrade.
- Test the full lead flow from widget question to `Lead Inbox`.

The widget `data-token` is public and can be copied, so anyone can send chat requests to your server. Allowed origins only stop browsers on other websites. What slows down a script is the rate limits, which count per minute by default:

- **Per address:** 60 requests to each public endpoint, chat included (`JANUA_RATE_LIMIT_MAX`). Making up new visitor or conversation IDs does not get around it.
- **Per conversation:** 10 chat messages (`JANUA_CHAT_RATE_LIMIT_MAX`).
- **Admin:** 10 login attempts per address (`JANUA_ADMIN_LOGIN_RATE_LIMIT_MAX`), and 120 requests per address without a valid session or API key (`JANUA_ADMIN_RATE_LIMIT_MAX`). An address that uses up the second limit cannot use a valid API key either until the window ends, so scripts that share an address with someone guessing keys are blocked too. Logging in counts only towards the first.

Request bodies over 100 KB are refused.

The address is that of the network connection. IPv6 addresses count per /64 network. If the server sees one address for many visitors, they share these limits, and login attempts by any of them can block Admin sign-in for all of them until the window ends. Sessions that are already signed in keep working. This happens:

- behind a reverse proxy without the settings below;
- where the container runtime hides client addresses. Docker Desktop does this, and Docker on a Linux server may do it for IPv6 connections to a published port.

To check, run `curl -si <your Janua URL>/api/widget-config` from two different networks within a minute, and over IPv6 too if your server has it. The 400 response is expected. If `X-RateLimit-Remaining` continues counting down on the second network instead of starting again, both share one address. In that case, put a reverse proxy in front, directly on the server rather than in a container, and use the settings below.

The limits slow abuse down but do not stop it:

- **One address can keep going all day** at the rates above: by default 60 chat messages and 60 lead forms every minute. One chat message can cause up to three requests to the chat model, and one to the model for the search by meaning.
- **A script can use up the daily limit of answers.** From one address, that takes about 9 minutes with the default of 500. Then every visitor gets only the lead form until 00:00 UTC. Only the limit per address slows this down.
- **The daily limit counts answers, not cost.** An answer that breaks off because the model fails does not count, but your provider may still bill for it.
- **Every accepted lead form calls your webhook**, if you have set one, so fake leads reach whatever is behind it.
- **The webhook does not go to local and private addresses** written in its URL or in a redirect, unless you set `JANUA_LEAD_WEBHOOK_ALLOW_PRIVATE_NETWORK=true`. Only turn this on when the webhook target is a service you run.
- **The database grows with anonymous requests.** They create conversations, messages and leads. By default, conversations are deleted 30 days after their last activity. Leads stay until you delete them. Watch the free disk space.
- **Someone with many addresses** is not held back by the limits per address. Use a strong Admin password, and keep the daily limit and your provider's spending limit.

Docker Compose keeps at most 50 MB of container logs per service, in five files of 10 MB; older lines are deleted.

Stop Janua before you open or copy `data/janua.db` with another program. If the file is opened while Janua runs, requests can fail with a disk I/O error until you restart Janua. This happens especially with Docker on macOS or Windows, where `data` is a bind mount. Stop it first:

```bash
docker compose --profile ollama stop app
```

Start it again when you are done:

```bash
docker compose --profile ollama start app
```

### Running behind a reverse proxy

A reverse proxy handles HTTPS and passes requests on to Janua over plain HTTP. Three settings are needed:

1. **`JANUA_PUBLIC_BASE_URL`**: the address people open, such as `https://chat.example.com`. The Admin accepts requests from this origin. Without it, signing in through an HTTPS proxy fails with a 403.
2. **`JANUA_TRUST_PROXY=true`**: takes the visitor's address from the proxy instead of the connection.
3. **In the proxy, `X-Forwarded-For`**: the proxy must overwrite this header with the visitor's address, or append the address to it. Janua uses the last entry.

In `.env`:

```bash
JANUA_PUBLIC_BASE_URL=https://chat.example.com
JANUA_TRUST_PROXY=true
```

In nginx, on the same machine and with Janua on its default port:

```nginx
server {
    listen 443 ssl;
    server_name chat.example.com;
    ssl_certificate     /path/to/fullchain.pem;
    ssl_certificate_key /path/to/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_buffering off;      # Show chat replies as they are written.
        proxy_read_timeout 300s;  # A slow local model can be silent for longer than the default 60s.
    }
}
```

- **Keep Janua's own port closed to the outside.** With `JANUA_TRUST_PROXY=true`, a client that reaches the port directly can forge the forwarded address and avoid every limit per address. For the same reason, leave the setting off when there is no proxy.
  - Docker Compose publishes the port on all interfaces by default, and a host firewall such as `ufw` may not block ports that Docker publishes.
  - If the proxy runs on the same machine, as in the example, also set `JANUA_BIND_ADDRESS=127.0.0.1` in `.env`.
  - If the proxy runs on another machine, allow only that machine to reach the port, in the network or cloud firewall.
- **Only one proxy is supported.** Behind two, such as a CDN in front of nginx, the last entry is the address of the outer proxy, not the visitor's.
- If `X-Forwarded-For` is missing, Janua uses `X-Real-IP`. A proxy that sets only `X-Real-IP` must also remove the `X-Forwarded-For` that clients send.

## Configuration

A setting is either in the Admin or on the server, never in both:

- **In the Admin** is what you decide about your business: what the assistant knows (`Business Knowledge`), how it behaves (`Assistant`), how the widget looks (`Website Widget`), and where leads are sent (`Lead Inbox` → `Notifications`). Changes need no restart.
- **On the server**, in `.env` or `config/agent-config.json`, is what is technical: the model provider, the Admin password, addresses, ports and rate limits. Janua reads these at startup.

**After an upgrade** from a version that had the address for leads, the trigger words or the prompts on the server, the first start copies them into the Admin. After that, the old places are ignored. The [changelog](./CHANGELOG.md) says what to check.

The quickstart script sets Janua up with local AI through Ollama. OpenAI is also available when you prefer a hosted model:

```bash
JANUA_LLM_PROVIDER=openai OPENAI_API_KEY=sk-... OPENAI_MODEL=gpt-4o-mini docker compose up -d
```

Without a provider setting, Janua uses `fake`, which returns a canned reply and is only meant for development.

Janua finds FAQs and passages of your sources by the words of a question and, with Ollama or OpenAI, also by its meaning, so that "how much" finds a page about pricing. This takes a second, small model: `nomic-embed-text` for Ollama, which Janua downloads by itself (about 270 MB), and `text-embedding-3-small` for OpenAI. Set `JANUA_EMBEDDING_MODEL` to use another model of the same provider. `JANUA_SEARCH_MIN_SIMILARITY`, from 0 to 1, sets how similar in meaning a question and a text must be. Unset, it depends on the model: 0.35 for `text-embedding-3-small`, 0.5 for `nomic-embed-text` and 0.5 for others. Lower finds more, higher finds less that does not belong. A text that is this similar is given to the assistant; the page it comes from is only linked under the answer when it is 0.1 more similar than that, because no model tells related and unrelated texts apart cleanly. To see how well a value suits your model, run `pnpm --filter @janua/api measure:similarity` in a [development setup](#development), with the variables of your provider set. After a change of model or provider, Janua processes the FAQs and passages again at startup, and finds them by words only until that is done. If the model does not work, answers go on with the search by words, and Janua keeps trying to process what is missing. If the model service refuses the request, for example because the API key is wrong, Janua tries again only after a restart or after you save an FAQ or a source.

The settings for reading websites are described in [Teach the assistant from your website](#teach-the-assistant-from-your-website).

Docker Compose reads environment variables from your shell and from `.env`. [`.env.example`](./.env.example) lists the common ones, including `JANUA_ADMIN_API_KEY` for the optional Admin API key. Keep `OPENAI_API_KEY` there: it is not read from `config/agent-config.json`.

If your CRM or automation tool runs on the same machine or private network, the [address for leads](#get-told-about-new-leads) may be one such as `http://192.168.1.10:5678/lead`. `Notifications` refuses to save it until you set `JANUA_LEAD_WEBHOOK_ALLOW_PRIVATE_NETWORK=true` on the server (off by default) and restart Janua. In Docker, `localhost` is Janua's own container: use `host.docker.internal` for the host with Docker Desktop, or the name of a service on the same Docker network. Those names work without the setting.

You can set the model provider and the Admin password in a file instead of `.env`. Only then, copy the example:

```bash
cp config/agent-config.example.json config/agent-config.json
```

The example has every field, including `"provider": "fake"`. Values in the file take precedence over the matching environment variables, so delete the fields you do not want to change. The Admin password is the exception: `JANUA_ADMIN_PASSWORD` and `JANUA_ADMIN_PASSWORD_HASH` win over `admin.password`.

Restart Janua after a change. With Docker Compose, that is `docker compose restart app` for the file, and `docker compose up -d app` for `.env`, which a plain restart does not read again. If a variable or a field in the file is invalid, it prints every problem and exits.

## Development

Requires Node.js 26 or newer and pnpm 12. With fnm or nvm, the included `.nvmrc` selects the right Node version. Node 26 does not include Corepack, so install pnpm with npm:

```bash
npm install -g pnpm@12.30.1
pnpm install
```

Run the API, widget, and Admin in watch mode, with the `fake` provider unless you set another:

```bash
pnpm dev
```

Open `http://localhost:3000/admin` (password `admin-key`) or `http://localhost:3000/demo`. Reload the page to see Admin and widget changes.

`pnpm dev` runs the server from `packages/api`, so it differs from Docker in two ways: it does not read `.env`, so set variables in your shell, and relative paths start there. By default the database is `packages/api/data/janua.db` and the config file is `packages/api/config/agent-config.json`.

Before you commit:

```bash
pnpm lint
pnpm check
```

`pnpm check` builds, type-checks and tests; it does not run lint.

## Architecture

Website widget -> Janua API -> SQLite + LLM provider -> Admin inbox and optional webhook.

- `packages/api`: the server. Hono HTTP API with streaming chat, Admin auth, LLM clients, and SQLite storage with Drizzle migrations. Code is grouped by domain, such as `lead` and `knowledge`.
- `packages/widget`: the embeddable widget, bundled without a framework.
- `packages/admin`: the Admin UI, built with React, Vite, and Tailwind CSS.
- `config`: optional server-side config; `config/agent-config.json` is ignored by git.
- `data`: runtime SQLite files, ignored by git.

[docs/architecture.md](./docs/architecture.md) follows a message through the code. The HTTP API is described in [packages/api/openapi.json](./packages/api/openapi.json) (OpenAPI 3.1).

## Contributing

Read these before opening a pull request:

- [Backend structure](./docs/coding-standards/backend-structure.md): where code goes, and how to add an endpoint or background work.
- [Frontend structure](./docs/coding-standards/frontend-structure.md): how the Admin UI is organized, and how to add a page.
- [Practices](./docs/coding-standards/practices.md): naming, errors, tests, and dependencies.

Coding agents start from [AGENTS.md](./AGENTS.md). CI runs lint, the checks, and a Docker smoke test on every pull request.

## Feedback

Have a feature request, found a bug, or want to chat about self-hosted AI lead capture?

Open an issue or email me at `markdba313 at gmail dot com`.

## License

Janua is open source software licensed under the [MIT License](./LICENSE).
