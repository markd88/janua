# Janua

**A chat assistant for your website that answers visitors' questions and brings you their contact details.** For small businesses that want both in one inbox, on a server of their own.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

- **Answers from what you give it:** your business details, FAQs, your website and texts. Answers link to the pages they are based on.
- **Asks for contact details** when a visitor wants a price, an appointment or a call.
- **Keeps every lead** with its conversation in the Lead Inbox, and tells you in Slack, in Discord or through your own webhook.
- **Shows what to improve:** how many conversations and leads there are, which questions had no answer, and whether everything behind the chat works.
- **Runs on your server**, with a local model or with OpenAI. With a local model, no conversation goes to a model provider.

Live chat and support desks are made for teams that answer messages all day. Janua does one thing: it turns questions on your website into leads that you can call back.

![The widget on a website](./docs/images/widget-chat.png)
![The Lead Inbox](./docs/images/admin-lead-inbox.png)
![The first steps on a new installation](./docs/images/admin-first-steps.png)

## Try it in 5 minutes

You need Docker with Compose, `git`, and `bash`. On Windows, use WSL. You need no account with a model provider. If Ollama already runs on this computer, stop it first: the script starts one of its own on the same port, 11434.

```bash
git clone https://github.com/markd88/janua.git
cd janua
./scripts/quickstart.sh
```

The script asks a few questions, and Enter takes the suggested answer to each, or keeps what `.env` has if you had one before. Your part takes 5 minutes, but two things can take longer:

- **Downloads:** Ollama, which runs the model, is several GB, and the model is 2 to 9 GB more, depending on which you choose.
- **A build:** the script pulls the published image of Janua. If it cannot, it says so and builds Janua from the source in the folder, which takes a few minutes.

Then:

1. Open the demo page, `http://localhost:3000/demo`, and ask something as a visitor would. Write "Please contact me" and send the form.
2. Open the Admin, `http://localhost:3000/admin`. The password is `admin-key` until you [set your own](./docs/going-live.md#before-you-go-live). Your lead is in the `Lead Inbox`.
3. Go on with `First steps`, the panel above the leads. It shows what is still to do, and how.

**With a coding agent**, paste this:

```text
Please clone Janua from https://github.com/markd88/janua.git, cd into the cloned folder, run ./scripts/quickstart.sh, and help me complete the interactive setup by following the script prompts.
```

### With OpenAI instead of a local model

Do not run the script for this, because it sets up Ollama. After `git clone` and `cd janua`:

```bash
cp .env.example .env
```

In `.env`, change these lines:

```bash
JANUA_LLM_PROVIDER=openai
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4o-mini
```

For another service that speaks OpenAI's API, change `OPENAI_BASE_URL` too: see [Model provider](./docs/configuration.md#model-provider). Then start Janua. This also builds it if there is no image to pull:

```bash
docker compose up -d
```

## Put it on your site

Three things have to fit together: an address of Janua that visitors can reach, your website among the allowed ones, and the code on your pages.

1. **The address.** In `.env`, set `JANUA_PUBLIC_BASE_URL` to the address of Janua that visitors' browsers can reach, such as `https://chat.example.com`. If your website has HTTPS, Janua needs it too, or browsers block the widget: see [Running behind a reverse proxy](./docs/going-live.md#running-behind-a-reverse-proxy).

2. **The allowed websites.** In `.env`, set `JANUA_ALLOWED_ORIGINS` to the address of your website: only `https://`, the name and, if it has one, the port. Separate several with commas. With and without `www` are two addresses:

   ```bash
   JANUA_ALLOWED_ORIGINS=https://www.example.com,https://example.com
   ```

   Then let Janua read `.env` again:

   ```bash
   docker compose up -d
   ```

3. **The code.** In the Admin, open `Website Widget`, click `Copy install code`, and paste it into your pages, before `</body>`. It looks like this:

   ```html
   <script src="https://chat.example.com/api/widget.js" data-token="your-public-site-token" defer></script>
   ```

If the chat button appears but the chat does not answer, your website is not among the allowed ones. The step `Put the widget on your website` in the Admin lists those that are.

**To try this on your own computer first,** leave `JANUA_PUBLIC_BASE_URL` as it is and set `JANUA_ALLOWED_ORIGINS=http://localhost:3000,http://localhost:8080`. Then run `docker compose up -d` in the folder of Janua, or the chat does not answer. Save a page with the code as `index.html` in an empty folder, and run this there:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080`. If you open the file directly, the widget does not work, because a file has no address that you could allow.

## Make it yours

- **What it knows:** `Business Knowledge` has your details, FAQs, website and texts. [More](./docs/using-janua.md#business-basics-and-faq)
- **How it looks:** `Website Widget` has the colour, greeting, suggested questions and lead form, with a live preview. [More](./docs/using-janua.md#customize-the-widget)
- **How it behaves:** `Assistant` has the prompts, the words that bring up the lead form, and the daily limit of answers. [More](./docs/using-janua.md#change-how-the-assistant-behaves)
- **Who gets told:** `Lead Inbox` → `Notifications` sends new leads to Slack, Discord or another service. [More](./docs/using-janua.md#get-told-about-new-leads)

Once visitors use it, `Activity` shows [what they ask and what had no answer](./docs/using-janua.md#see-how-the-chat-is-used).

## Run it for real

- **Password:** [set your own](./docs/going-live.md#before-you-go-live) before anyone else can reach Janua.
- **Address and HTTPS:** put it [behind a reverse proxy](./docs/going-live.md#running-behind-a-reverse-proxy).
- **Limits:** know [what they stop](./docs/going-live.md#how-requests-are-limited), and [what they do not](./docs/going-live.md#what-the-limits-do-not-stop).
- **Model:** choose the [provider and the model](./docs/configuration.md#model-provider).
- **Backups:** [make them regularly](./docs/backup-and-restore.md). They hold secrets.
- **Upgrades:** [upgrade, or go back](./docs/upgrading.md).

## How it works

The widget sends a visitor's message to the Janua server. The server finds what fits it in your business knowledge, asks the model, and streams the answer back. When the visitor wants to be contacted, the widget shows the lead form. The server stores the lead in a SQLite database, `data/janua.db`, shows it in the Admin, and sends it to your webhook if you have set one.

[Architecture](./docs/architecture.md) follows a message through the code, and [openapi.json](./packages/api/openapi.json) describes the HTTP API.

## Documentation

- [Using Janua](./docs/using-janua.md)
- [Going live](./docs/going-live.md)
- [Configuration](./docs/configuration.md)
- [Upgrading](./docs/upgrading.md)
- [Backup and restore](./docs/backup-and-restore.md)
- [Changelog](./CHANGELOG.md) and [roadmap](./ROADMAP.md)

## Contributing and feedback

[CONTRIBUTING.md](./CONTRIBUTING.md) says how to run and change the code. For a security problem, see [SECURITY.md](./SECURITY.md).

Have a feature request, found a bug, or want to chat about self-hosted AI lead capture? Open an issue or email me at `markdba313 at gmail dot com`.

## License

Janua is open source software under the [MIT License](./LICENSE).
