# Going live

What to do before others can reach Janua, what its limits stop and what they do not, and how to run it behind a reverse proxy.

- [Before you go live](#before-you-go-live)
- [How requests are limited](#how-requests-are-limited)
- [What the limits do not stop](#what-the-limits-do-not-stop)
- [Running behind a reverse proxy](#running-behind-a-reverse-proxy)
- [Keep it running](#keep-it-running)

## Before you go live

`First steps`, above the Lead Inbox in the Admin, ticks off what it can see. This list has the rest too.

1. **Set your own password.** Until you do, it is `admin-key`, which everyone knows. In `.env`, in the folder of Janua, set a long random one, for example from `openssl rand -hex 32`:

   ```bash
   JANUA_ADMIN_PASSWORD='your long password'
   ```

   If `JANUA_ADMIN_API_KEY` in `.env` is `admin-key`, replace or remove it too: earlier versions of the quickstart wrote it there, and it gives the same access as the password. Until you do, `First steps` does not tick off this step.

   Then run `docker compose up -d`. A new password signs everyone out. Put the password in single quotes: without them, Docker Compose changes one that has a `$` or ` #` in it. A password with a single quote in it cannot be written like this, so choose one without. [The Admin password](configuration.md#the-admin-password) lists the other places where it can be set.

2. **Allow only your own website.** `JANUA_ALLOWED_ORIGINS` lists the websites on which the widget works: see [Put it on your site](../README.md#put-it-on-your-site). Take out test addresses such as `http://localhost:8080`, and do not use `*`, which allows every website.

3. **Give Janua a public address with HTTPS.** Run it [behind a reverse proxy](#running-behind-a-reverse-proxy), and set `JANUA_PUBLIC_BASE_URL` to the address that people open. The Admin also works over plain HTTP, but then the password and visitors' messages travel unencrypted.
   - With an `https` address, browsers send the Admin's session cookie only over HTTPS. Signing in at a plain HTTP address then does not work, because the browser drops the cookie. Most browsers make an exception for `localhost` and `127.0.0.1`.
   - The code for your website has this address too, so copy it again after a change.

4. **Use a real model.** Without a [model provider](configuration.md#model-provider), Janua gives a canned reply. If your provider bills you, set a spending limit there.

5. **Set the daily limit of answers** in the Admin under [`Assistant`](using-janua.md#change-how-the-assistant-behaves), to suit a busy day.

6. **Make a backup**, and keep making them: see [Backup and restore](backup-and-restore.md). Before an upgrade, read [Upgrading](upgrading.md).

7. **Test it all** on your real website: ask a question, send the lead form, and find the lead in the `Lead Inbox`.

Leave these as they are:

- **Rate limiting** stays on, especially for public chat requests.
- **Ollama** stays private. Its API has no authentication, so Docker Compose publishes port 11434 only on `127.0.0.1`.
- **The Admin API key** stays unset, unless scripts need the Admin API. It gives the same access as the password. If you need one, set `JANUA_ADMIN_API_KEY` to a long random value, for example from `openssl rand -hex 32`. Without a key, only signing in with the password works.

## How requests are limited

The widget `data-token` is public and can be copied, so anyone can send chat requests to your server. Allowed origins only stop browsers on other websites. What slows down a script is the rate limits, which count per minute by default:

- **Per address:** 60 requests to each public endpoint, chat included (`JANUA_RATE_LIMIT_MAX`). Making up new visitor or conversation IDs does not get around it.
- **Per conversation:** 10 chat messages (`JANUA_CHAT_RATE_LIMIT_MAX`).
- **Admin:** 10 login attempts per address (`JANUA_ADMIN_LOGIN_RATE_LIMIT_MAX`), and 120 requests per address without a valid session or API key (`JANUA_ADMIN_RATE_LIMIT_MAX`). An address that uses up the second limit cannot use a valid API key either until the window ends, so scripts that share an address with someone guessing keys are blocked too. Logging in counts only towards the first.

Request bodies over 100 KB are refused.

The address is that of the network connection. IPv6 addresses count per /64 network. If the server sees one address for many visitors, they share these limits, and login attempts by any of them can block Admin sign-in for all of them until the window ends. Sessions that are already signed in keep working. This happens:

- behind a reverse proxy without [its settings](#running-behind-a-reverse-proxy);
- where the container runtime hides client addresses. Docker Desktop does this, and Docker on a Linux server may do it for IPv6 connections to a published port.

To check, run `curl -si <your Janua URL>/api/widget-config` from two different networks within a minute, and over IPv6 too if your server has it. The 400 response is expected. If `X-RateLimit-Remaining` continues counting down on the second network instead of starting again, both share one address. In that case, put a reverse proxy in front, directly on the server rather than in a container, and use [the settings for one](#running-behind-a-reverse-proxy).

## What the limits do not stop

The limits slow abuse down but do not stop it:

- **One address can keep going all day** at the rates above: by default 60 chat messages and 60 lead forms every minute. One chat message can cause up to three requests to the chat model, and one to the model for the search by meaning.
- **A script can use up the daily limit of answers.** From one address, that takes about 9 minutes with the default of 500. Then every visitor gets only the lead form until 00:00 UTC. Only the limit per address slows this down.
- **The daily limit counts answers, not cost.** An answer that breaks off because the model fails does not count, but your provider may still bill for it.
- **Every accepted lead form calls your webhook**, if you have set one, so fake leads reach whatever is behind it.
- **The webhook does not go to local and private addresses** written in its URL or in a redirect, unless you [allow it](configuration.md#leads-to-a-service-on-your-own-network).
- **The database grows with anonymous requests.** They create conversations, messages and leads. By default, conversations are deleted 30 days after their last activity. Leads stay until you delete them. Watch the free disk space.
- **Someone with many addresses** is not held back by the limits per address. Use a strong Admin password, and keep the daily limit and your provider's spending limit.

## Running behind a reverse proxy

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

## Keep it running

Docker Compose keeps at most 50 MB of container logs per service, in five files of 10 MB; older lines are deleted.

Stop Janua before you open or copy `data/janua.db` with another program. If the file is opened while Janua runs, requests can fail with a disk I/O error until you restart Janua. This happens especially with Docker on macOS or Windows, where `data` is a bind mount. Stop it first:

```bash
docker compose --profile ollama stop app
```

Start it again when you are done:

```bash
docker compose --profile ollama start app
```
