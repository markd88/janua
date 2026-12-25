# Configuration

The settings on the server: where they are, and what the less obvious ones do. [`.env.example`](../.env.example) lists the common variables, each with a comment and most with their default.

- [Where a setting lives](#where-a-setting-lives)
- [After a change](#after-a-change)
- [Model provider](#model-provider)
- [Search by meaning](#search-by-meaning)
- [The Admin password](#the-admin-password)
- [The version that runs](#the-version-that-runs)
- [Leads to a service on your own network](#leads-to-a-service-on-your-own-network)
- [The configuration file](#the-configuration-file)

## Where a setting lives

A setting is either in the Admin or on the server, never in both:

- **In the Admin** is what you decide about your business: what the assistant knows (`Business Knowledge`), how it behaves (`Assistant`), how the widget looks (`Website Widget`), and where leads are sent (`Lead Inbox` → `Notifications`). Changes need no restart.
- **On the server**, in `.env` or `config/agent-config.json`, is what is technical: the model provider, the Admin password, addresses, ports and rate limits. Janua reads these at startup.

Docker Compose reads the variables from `.env` in the folder of Janua, and from your shell. The shell wins, but only for the command that you run there, so put what should stay into `.env`.

These settings are described where you need them:

| Setting                                                                | Described in                                                                                  |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Websites on which the widget works                                     | [Put it on your site](../README.md#put-it-on-your-site)                                       |
| Public address, trust in a proxy, the address the port is published on | [Running behind a reverse proxy](going-live.md#running-behind-a-reverse-proxy)                |
| Rate limits                                                            | [How requests are limited](going-live.md#how-requests-are-limited)                            |
| Admin API key                                                          | [Before you go live](going-live.md#before-you-go-live)                                        |
| Reading websites                                                       | [Teach the assistant from your website](using-janua.md#teach-the-assistant-from-your-website) |

**After an upgrade** from a version before 0.2.0, which had the address for leads, the trigger words or the prompts on the server, the first start copies them into the Admin. After that, the old places are ignored. The [changelog](../CHANGELOG.md) says what to check.

## After a change

Janua reads its settings when it starts. After a change in `.env`:

```bash
docker compose up -d app
```

A plain restart does not read `.env` again, but it is enough after a change in [`config/agent-config.json`](#the-configuration-file):

```bash
docker compose restart app
```

If a variable or a field in the file is invalid, Janua prints every problem and exits. This shows them:

```bash
docker compose logs app
```

## Model provider

`JANUA_LLM_PROVIDER` is one of these:

- **`ollama`**: a local model. The [quickstart](../README.md#try-it-in-5-minutes) sets it up, with the model in `OLLAMA_MODEL`. Docker Compose starts Ollama only with `--profile ollama`.
- **`openai`**: OpenAI, or another service that speaks its API. It needs `OPENAI_API_KEY`.
- **`fake`**: a canned reply, only meant for development. It is the default.

For OpenAI, in `.env`:

```bash
JANUA_LLM_PROVIDER=openai
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4o-mini
```

For another service, also set `OPENAI_BASE_URL` to the address of its API, such as `https://llm.example.com/v1`, and `OPENAI_MODEL` to one of its models. If it has a model for embeddings, name it in `JANUA_EMBEDDING_MODEL`, for the [search by meaning](#search-by-meaning).

Keep `OPENAI_API_KEY` in `.env`: it is not read from `config/agent-config.json`.

## Search by meaning

Janua finds FAQs and passages of your sources by the words of a question and, with Ollama or OpenAI, also by its meaning, so that "how much" finds a page about pricing. This takes a second, small model: `nomic-embed-text` for Ollama, which Janua downloads by itself (about 270 MB), and `text-embedding-3-small` for OpenAI. Set `JANUA_EMBEDDING_MODEL` to use another model of the same provider.

`JANUA_SEARCH_MIN_SIMILARITY`, from 0 to 1, sets how similar in meaning a question and a text must be. Lower finds more, higher finds less that does not belong. Unset, it depends on the model: 0.35 for `text-embedding-3-small`, 0.5 for `nomic-embed-text` and 0.5 for others.

- **A text that is this similar is given to the assistant.** The page it comes from is only linked under the answer when it is 0.1 more similar than that, because no model tells related and unrelated texts apart cleanly.
- **To see how well a value suits your model**, run `pnpm --filter @janua/api measure:similarity` in a [development setup](../CONTRIBUTING.md#run-it), with the variables of your provider set.
- **After a change of model or provider**, Janua processes the FAQs and passages again at startup, and finds them by words only until that is done.
- **If the model does not work**, answers go on with the search by words, and Janua keeps trying to process what is missing. If the model service refuses the request, for example because the API key is wrong, Janua tries again only after a restart or after you save an FAQ or a source.

## The Admin password

Set it in one of these places. The first that has a value wins:

1. `JANUA_ADMIN_PASSWORD_HASH` in `.env`, so that the password itself is written nowhere. [`.env.example`](../.env.example) has the command that makes the hash.
2. `JANUA_ADMIN_PASSWORD` in `.env`.
3. `admin.password` in [`config/agent-config.json`](#the-configuration-file).

If none is set at the first start, it is `admin-key`. Changing the password signs everyone out at the next start. It is stored in the database and stays until you set a different one, also if you remove the setting.

## The version that runs

`JANUA_VERSION` in `.env` picks the published image that Docker Compose runs. Write the number without a `v`: `0.2.0` stays at that version, and `0.2` gets its fixes too. When it is unset, that is `latest`.

Nothing upgrades by itself: Docker Compose uses the image that is on the machine until you pull another. Only Compose and the quickstart read this setting. [Upgrading](upgrading.md) has the commands, also for [running your own build](upgrading.md#from-source).

## Leads to a service on your own network

If your CRM or automation tool runs on the same machine or private network, the [address for leads](using-janua.md#get-told-about-new-leads) may be one such as `http://192.168.1.10:5678/lead`. `Notifications` refuses to save it until you set `JANUA_LEAD_WEBHOOK_ALLOW_PRIVATE_NETWORK=true` (off by default) and restart Janua. Only turn this on when the receiver is a service you run.

In Docker, `localhost` is Janua's own container. Use `host.docker.internal` for the host with Docker Desktop, or the name of a service on the same Docker network. Those names work without the setting.

## The configuration file

You can set the model provider and the Admin password in a file instead of `.env`. Only then, copy the example:

```bash
cp config/agent-config.example.json config/agent-config.json
```

The example has every field, including `"provider": "fake"`. Values in the file take precedence over the matching environment variables, so delete the fields you do not want to change. The [Admin password](#the-admin-password) is the exception: there, the variables win.
