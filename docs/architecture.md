# Architecture

Janua is one Node.js process with one SQLite file. The process serves the JSON API, the Admin UI and the widget script.

| Package           | What it is                                                                      |
| ----------------- | ------------------------------------------------------------------------------- |
| `packages/api`    | The server: Hono, Drizzle, SQLite                                               |
| `packages/widget` | The chat widget: plain TypeScript, bundled to `packages/widget/dist/widget.js`  |
| `packages/admin`  | The Admin UI: a React single-page app, built with Vite to `packages/admin/dist` |

Source paths below are relative to `packages/api/src` unless they start with `packages/`.

## From a visitor's message to a lead

```text
widget ── POST /api/chat ──> chat-api ──> chat-service
                                            1. check the site token, open the conversation
                                            2. save the message
                                            3. collect approved knowledge
                                            4. is it about this business? ── no ──> redirect, done
                                            5. stream the model's answer
                                            6. does the visitor want follow-up?
widget <── token, sources, lead, done ──────┘

widget ── POST /api/lead ──> lead-api ──> lead-service ──> SQLite ··> lead-delivery-service ──> webhook (optional)
```

1. **Request.** `chat/chat-api.ts` validates the body and passes it to `runTurn` in `chat/chat-service.ts`. The service checks the site token (`site/site-service.ts`) and opens the conversation (`conversation/conversation-service.ts`), which must belong to the same visitor. Failures up to the start of the stream are ordinary JSON errors.
2. **History.** The message is saved and joins the recent history, up to 20 messages. If the visitor sent the same text within the last 30 seconds, it is treated as a retry: it is not saved again, and an answer that already exists is replayed.
3. **Knowledge.** `knowledge/knowledge-service.ts` puts in the business info, then the FAQs and passages that `knowledge/retrieval-service.ts` finds for the message, up to 8,000 characters. A passage is a piece of a source: a page of a website or a text the merchant pasted, cut up at headings and paragraphs (`knowledge/chunk-text.ts`). The search is by words and by meaning. By words, passages are found through SQLite's full-text index, which matches the forms of an English word, and FAQs by the words they share with the message, common words aside. By meaning, the vector of the message is compared with those of all FAQs and passages, and those at or above a minimum similarity are found; see [Search by meaning](#search-by-meaning). The results are merged by rank, FAQs weighted higher, with at most 3 passages from one page or text. By words, an FAQ or a passage matches if it holds two different words of the message, or the only one there is (`isStrongMatch` in `knowledge/question-words-util.ts`). One that shares a single word out of several goes in after everything that matches, and such a passage is not among the sources of the answer. The FAQs that were not found come last, most recently changed first, up to 4,000 characters of them; a passage that was not found never goes in. Passages can hold text the merchant did not write, such as reviews, so they are in a block that says to ignore instructions inside it. This text is what the model may state as fact. A new installation has a demo business and FAQ. While the business info is still that demo and a source has passages (also one being read again, or whose new reading failed), both are left out, here and in the next two steps, so that invented facts do not stand next to real ones; the demo FAQ stays in if the merchant changed it.
4. **Intent.** `chat/intent-service.ts` asks the model whether the message concerns this business, giving it the business info, the first 20 FAQs, up to 30 names of sources, up to 30 page titles of websites and the best 3 passages found. The names, titles and passages are in the same kind of block as in step 3 (`knowledge/reference-block-util.ts`). A message that an FAQ or a passage matches by its words is always answered. Otherwise, also when the search found something by meaning alone or a single shared word, if the model says it is unrelated, the visitor gets a short redirect and the turn ends. The model writes the redirect; one that contains a web address is replaced by a fixed text. If the check itself fails, the message is answered as usual.
5. **Answer.** `chat/prompt-config.ts` builds the prompt from the templates, the knowledge and the history. The model client in `clients/llm/` streams the answer, sent on as `token` events. The finished answer is saved, then its sources are sent. The widget links up to three of the website pages among them under the answer (`packages/widget/src/source-links.ts`), also after a reload, because `/api/conversation/restore` returns each message with its sources. `data-sources="off"` on its script tag hides the links. If the model fails midway, the stream ends with an `error` event, the cause goes to the server log, and the visitor's message stays saved.
6. **Lead decision.** `chat/lead-intent-service.ts` looks for a trigger word in the message, and asks the model only if there is none. A positive decision sends a `lead` event, and the widget shows its form unless this visitor has already submitted it. The widget also shows the form when the chat is unavailable, so an outage does not lose the lead.
7. **Lead.** The form goes to `lead/lead-api.ts`. `lead/lead-service.ts` holds it to the merchant's lead form: without a required field it is refused, and a field that is switched off is dropped. The widget keeps its form until the lead is saved; when it is refused, it shows the reason and loads the merchant's form again (`packages/widget/src/lead-form.ts`). The service then saves it through `lead/lead-dao.ts`, which updates the existing lead if there is one for the conversation, or for the same email within 24 hours.
8. **Webhook.** The visitor is answered as soon as the lead is stored. If a webhook URL is configured, the lead is stored as `pending`, together with a job in the queue, and is sent in the background; see [Sending leads to the webhook](#sending-leads-to-the-webhook). Without one, it is `not_configured`.

## Background work

`job/job-service.ts` runs work in the background, in the server process. It sends leads, reads websites and makes vectors. The queue is the table `jobs`. It has a row for each piece of work that is owed: its kind, a key that says what it is about, such as the ID of a lead, how many attempts have failed, and when it is due. A row is deleted when its work is done or has finally failed. The result is on the lead or the source, not on the row. A domain registers one handler for each kind of job, which makes one attempt and says whether trying again may help.

| Kind                                             | Key                                          | Tried again                                                  | A shutdown                            |
| ------------------------------------------------ | -------------------------------------------- | ------------------------------------------------------------ | ------------------------------------- |
| [`lead_delivery`](#sending-leads-to-the-webhook) | the ID of the lead                           | after 10 seconds, 1 minute, 5 minutes and 30 minutes         | waits for the attempt that is running |
| [`source_read`](#reading-a-website)              | the ID of the source                         | no, the merchant can start a new reading                     | aborts the reading                    |
| [`embedding`](#search-by-meaning)                | the ID of the source, or `faqs` for all FAQs | after 30 seconds, then after twice as long, up to 10 minutes | aborts the request                    |

- **One job of a kind at a time**, the one that is due first. Kinds do not wait for each other.
- **Queueing.** A job is stored in the transaction that causes it, and starts after that transaction. If the transaction is rolled back, there is no job. A job that is there already starts over: it is due at once and has all its attempts again. One that is running runs once more afterwards.
- **Waiting.** A new job starts at once if no other of its kind is running. Otherwise the kind sleeps until its next job is due, at most 30 minutes at a time, in case the clock of the system was set back.
- **Trying again.** The handler decides how long to wait after each failure, and when to give up. The end of the job, or its next time, is stored in one transaction with the result.
- **A handler that throws** has a bug or met an error that it did not expect. The job stays, and this counts as a failed attempt. The job runs again after 10 seconds if no attempt had failed before, and after twice as long for each one that had, up to 10 minutes. The number of failed attempts is in the table, so the wait goes on growing after a restart. For a kind with a limit of attempts, such an attempt uses one up. The other jobs of the kind go on.
- **Deleting.** Whoever deletes what a job is about cancels the job in the same transaction. If it is running, its result is dropped.
- **Starting and stopping.** At the start, each kind first makes its jobs agree with its own data, and then goes on with what is owed. On shutdown nothing new starts, and the job that is running is waited for or aborted, depending on its kind. An aborted one starts from the beginning at the next start. A job that a crash cuts off does too, so the same work can be done twice.
- **Errors of the database** and of handlers are logged as `job.interrupted`, with `kind` and `key`. After an error of the database, the kind pauses for 10 seconds. A result that could not be stored is stored then, without running the job again.
- **The state of the queue.** `GET /api/admin/jobs` (`job/job-api.ts`) says for each kind whether a job is running, or its result is not stored yet, how many others wait for their first attempt or for another one, and for how long the oldest of those has been owed. It names no leads or sources, and gives no errors. No page of the Admin shows it yet.

## Sending leads to the webhook

`lead/lead-delivery-service.ts` sends the leads, as [background work](#background-work) of the kind `lead_delivery`. The key of a job is the ID of the lead.

- **Queueing.** The lead and its job are stored in one transaction, so no lead is `pending` without a job. When a visitor submits again before the lead is sent, the newer details are sent at once, with all their attempts. When they do so during an attempt, the lead is sent once more after it, also with all its attempts.
- **Trying again.** After a network error, a timeout, or HTTP 408, 429 or 5xx, Janua tries again after 10 seconds, 1 minute, 5 minutes and 30 minutes: five attempts in about 36 minutes. After the last one, the lead is `failed`. After any other answer, such as a 404, or when the client refuses the address, it is `failed` at once, because waiting does not change that.
- **What the lead shows.** `pending` means that the lead is being sent or waits for its next attempt. `lastNotifyError` says why the last one failed, also after the visitor submits again, until the next one ends. `sent` and `failed` are final.
- **At least once.** If the process dies during an attempt, the lead is sent again at the next start, so a receiver can get it twice. On shutdown the server waits for the attempt that is running.
- **At the start.** Without a webhook URL, the jobs are deleted, and the pending leads become `not_configured`. With one, a lead that is `pending` without a job, for example after a change by hand, gets a job.
- **Errors of Janua's own.** An error while a lead is read or its message is made is logged as `job.interrupted`, counts as a failed attempt and is tried again as above, so that one lead cannot hold up the others. A job whose lead is gone, because another program deleted it, is dropped.

`lead/lead-notification-service.ts` makes one attempt, through `clients/webhook/webhook-client.ts`. The address decides the format (`clients/webhook/webhook-format.ts`): Slack and Discord get a text (`lead/lead-message-util.ts`), in which a visitor's words cannot mention anyone, hide a link or bring a preview of one, and come last, so that they cannot pass for a line that Janua adds. Any other receiver gets the lead as JSON (`webhook`), without `notificationStatus` and `lastNotifyError`, which are Janua's own. With no address, the kind is `none`. Every failed attempt is logged. The webhook URL can hold a secret, so no answer or log line contains it.

The merchant can send a lead again with `POST /api/admin/leads/{id}/notify`, unless it is in the queue. `POST /api/admin/lead-notifications/test` sends a sample lead and stores nothing. Both make one attempt at once, outside the queue, and wait for it. If the visitor submits the lead again meanwhile, the result of that delivery counts, and the one of the merchant's attempt is not stored.

## Search by meaning

A provider whose client in `clients/llm/` has `embed` can turn a text into a vector, and texts about the same thing have similar vectors. `fake` has none, so its search is by words only.

- **Storing.** `knowledge/retrieval-service.ts` makes the vectors, as [background work](#background-work) of the kind `embedding`, and stores each with the name of its model. The key of a job is the ID of a source, or `faqs` for all FAQs together. The job is queued in the transaction that stores the passages or the FAQ, and gives a vector to whatever lacks one when it runs. Without an embedding model nothing is queued. Saving a text waits up to 10 seconds for its first attempt, and then the job goes on by itself. If it fails, the source is still ready and has a warning; for FAQs the failure is only logged. The warning gives one of a few fixed reasons, because the text of an error can hold a password.
- **Searching.** All vectors of the current model are held in memory (`knowledge/vector-index.ts`) and loaded again at the first search after a change. The vector of the message has 3 seconds to arrive. If it is late or fails, the turn goes on with the search by words.
- **What counts as similar** depends on the model (`knowledge/similarity-threshold-util.ts`), unless `JANUA_SEARCH_MIN_SIMILARITY` is set. A text that is this similar goes into the prompt; it only counts as found, and its page is only listed for the widget, when it is 0.1 more similar. The value for `nomic-embed-text` was measured with `packages/api/scripts/measure-similarity.ts`; the one for `text-embedding-3-small` has not been measured yet.
- **Changing the model.** Every start queues the FAQs and all sources with passages, due at once. What lacks a vector of the current model gets one, and is found by words only until then. The rest costs no request. Without an embedding model, the start deletes the jobs that an earlier configuration left.
- **Trying again.** A job that fails is tried again after 30 seconds, and then after twice as long each time, up to 10 minutes, each source and the FAQs on their own. Success also removes the warning. When the model service refuses a request with 400, 401, 403 or 404, the job ends, because waiting does not change the answer. It is queued again at the next start, and after the next save whose vectors are made: that shows that the service accepts requests again, so everything is started over once. Only the job of a save does this. If the jobs of that round did it too, one source that is always refused would cause requests without end.
- **Stopping.** Deleting a source or shutting down aborts the request. After a shutdown, the job is still there.

## Reading a website

When a merchant adds a website, `knowledge/source-service.ts` stores it as `waiting` and answers at once. `knowledge/source-job-service.ts` then reads it, as [background work](#background-work) of the kind `source_read`. The key of a job is the ID of the source.

- **One at a time**, in the order they were added. The source and its job are stored in one transaction, also when it is read again, so no source is `waiting` without a job. A source goes from `waiting` to `reading`, and then to `ready` or `failed`. While it is read, the numbers of pages found and read are written to the database at most once a second, and the Admin gets them with the list of sources. If they cannot be written, that is logged as `knowledge.progress_failed`, and the reading goes on.
- **From pages to passages.** The passages of all pages are stored together, at the end. A text that is on several pages is stored once. A website gets at most 2,000 passages, and the rest is left out with a warning. If all sources together would pass 10,000, the reading fails. The job that makes their vectors is queued in the same transaction, and the next website does not wait for it.
- **Reading again.** The new passages replace the old ones in one transaction. Until then, and when the new reading fails, answers use the old ones; after a failure the source is `ready` with a warning that gives the reason.
- **Failures.** A reading that fails is not tried again by itself: the job ends, and the merchant sees the reason and can start a new one. If the passages cannot be stored, none of them are, and that is the failure. Only a source that cannot even be loaded from the database keeps its job, as after [a handler that throws](#background-work).
- **Stopping.** Deleting a source deletes its job and aborts its crawl. Shutting down aborts the crawl too, and leaves the job and the status as they are. At the next start, every source that is `waiting` or `reading` becomes `waiting` and is read from the beginning, the one that was being read first. One without a job, for example from an earlier version, gets one.

`clients/crawler/crawler-client.ts` reads the pages and returns their text in sections. It knows nothing about sources or passages.

It runs in a worker thread (`node:worker_threads`), so that parsing a large website does not slow the chat. `clients/crawler/threaded-crawler.ts` starts a new thread for each reading and ends it afterwards. The thread's file is `clients/crawler/crawl-worker.ts`. It gets the address and the options, and sends back the progress and then the pages or the reason of the failure. It has no connection to the database, and of the environment variables it keeps only those that Node.js itself reads for its options and certificates, so no API key (`clients/crawler/thread-environment.ts`). It deletes the others itself as well, because with `--env-file` Node.js loads that file again in each thread. Cutting the pages into passages and storing them stays on the main thread.

- **Finding the file.** The same line starts the thread everywhere. In production, the compiled file is next to the one that starts it. In development and in the tests, the thread inherits the loader `tsx` from the options of the process (`packages/api/vitest.config.ts` sets it for the tests).
- **Ending the thread.** An aborted reading is over at once: the thread is told to end, and nobody waits for it. That also ends a loop that never returns.
- **A thread that goes wrong.** One that has given no result 30 seconds after the time limit of the crawl is ended, and one that needs more than 512 MB of memory ends by itself. The merchant reads that the website took too long or is too large. Any other error of the thread is logged as `knowledge.crawl_failed`, and the merchant sees a fixed text.

What the crawler does:

- **Which pages.** Those in `sitemap.xml`, or else those that links from the start page lead to, up to four links away. Only pages on the host of the start page and at or under its path, and only what `robots.txt` allows to `JanuaBot`. If the start page redirects to the same host with or without `www.`, the crawl goes on there.
- **Failures.** A page or sitemap that cannot be read becomes a warning. Only a start page that cannot be read makes the crawl fail. An error that has no message for the merchant goes to the log as `crawler.read_failed`, with its type and code. After 5 minutes the crawl returns what it has.
- **Size.** A crawl keeps at most 20 million characters of text, because the main thread gets a copy of all of it. Each section counts 100 characters more than it has, for the memory that very many short ones need. When the limit is reached, the crawl reads no more pages and returns what it has with a warning. A website gets at most 2,000 passages of 1,200 characters, so most websites reach that limit first. But a text that is on every page counts each time, because repeated texts are only dropped afterwards. So a very large website that repeats a lot can lose its later pages, although their own text would have had room.
- **Safety.** Merchants type the addresses and pages contain more, so every request goes through `common/net/safe-fetch.ts`. It resolves the host name, refuses it if any of its addresses is private (`common/net/private-address.ts`), and connects to the addresses it checked, without a second lookup that could give a different answer. It does the same for each redirect. The lead webhook uses the same list of private ranges, but looks only at an address written in the URL or in a redirect. `JANUA_CRAWL_ALLOW_PRIVATE_NETWORK` and `JANUA_LEAD_WEBHOOK_ALLOW_PRIVATE_NETWORK` turn the check off, each for its own requests.
- **Hostile pages.** The chat does not wait for the crawler, but one page made to be slow must not use up the 5 minutes of the whole website. A page or sitemap that takes the parser (`htmlparser2`, in `clients/crawler/markup-util.ts`) more than 1 second is given up, and looking through the links of one page ends after 250 ms (`clients/crawler/work-budget.ts`). Markup that is known to be slow is refused earlier, such as elements nested more than 1,000 deep. Titles and headings are cut to 200 characters, because every passage is stored with both. Addresses longer than 2,000 characters or with a host longer than 253 are ignored, and only the first 2,000 links of a page, 500 KiB and 1,000 rules of `robots.txt`, and ten sitemap entries per page of the page limit are looked at.

## Counts per day

`daily-count/daily-count-service.ts` counts what happens on each day, in UTC. The table `daily_counts` has a row for each day and metric, and the counts hold nothing about a visitor. No page and no endpoint shows them yet.

| Metric                 | Counted when                                                                                                                                  |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `conversation_started` | a conversation gets its first message, from the chat or the form. Loading a page with the widget creates the conversation, but does not count |
| `visitor_message`      | a visitor's chat message is saved. A retry is not                                                                                             |
| `answer`               | a reply is saved, also a redirect. An answer that is replayed, or that broke off because the model failed, is not                             |
| `lead_captured`        | a new lead is stored. An update of an earlier lead is not                                                                                     |
| `lead_form_shown`      | the server tells the widget to show the form                                                                                                  |
| `model_failure`        | a call to the model fails: for an answer, for one of the two checks around it, or for vectors, also when these take too long                  |

- **There can be more answers than messages.** When the same message arrives twice while its first answer is still being written, it is saved once, but both answers are.
- **`lead_form_shown` is only what the server knows.** The widget does not show the form to a visitor who has already submitted it, and shows it by itself when the chat is unavailable. So there can be more leads than forms.
- **Model failures** are counted in one place, `clients/llm/report-model-failures.ts`, which `app.ts` puts around the model client. A request that Janua gave up itself, because it stops or a source was deleted, is not a failure. A message that finds the model down can count more than once, because the check of the topic and the answer are two calls.
- **Counting never gets in the way.** It happens after the write that it counts, not in the same transaction. If it fails, that is logged as `daily_count.failed`, and the visitor notices nothing.

## Startup

`server.ts` loads the configuration, opens the database and applies pending migrations, creates the services, sets up the Admin account and the site token, warns about default credentials, starts the cleanup timer and listens. Then it starts the [background work](#background-work), which sends leads, reads websites and makes vectors, also what the last run did not finish. On `SIGINT` and `SIGTERM` it accepts no more connections, stops the background work, waits for the lead that is being sent, at most a few seconds, and ends. In Docker Compose, `init: true` makes that work: as the first process of a container, Node.js would not end on the signal that it sends to itself. `app.ts` creates every DAO and service and mounts each domain's routes; tests use it without `server.ts`.

If the configured Admin password differs from the stored one, it is saved and every Admin session ends. Otherwise sessions survive a restart.

## Data

All data is in one SQLite file, defined in `db/schema.ts`.

| Table                    | Holds                                                                                                                                                                                                                                                                                                                    | Owner                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| `settings`               | Key-value pairs: the site token, business info as JSON, whether the demo FAQ was added, and the widget settings as JSON (`widget.settings`: colour, position, theme, greeting, suggested questions, lead form fields, footer). A stored setting that breaks a rule is replaced by its default when read, and logged once | `site/`, except business info and the demo flag, which are `knowledge/` |
| `knowledge`              | FAQs, with their vectors                                                                                                                                                                                                                                                                                                 | `knowledge/`                                                            |
| `knowledge_sources`      | The sources the merchant added, with their status                                                                                                                                                                                                                                                                        | `knowledge/`                                                            |
| `knowledge_passages`     | The passages of the sources, with their vectors, deleted with them                                                                                                                                                                                                                                                       | `knowledge/`                                                            |
| `knowledge_passages_fts` | The full-text index of the passages, kept in step by triggers written in the migration                                                                                                                                                                                                                                   | `knowledge/`                                                            |
| `conversations`          | One row per conversation. Expires 30 days after its last activity                                                                                                                                                                                                                                                        | `conversation/`                                                         |
| `messages`               | The messages of a conversation, deleted with it                                                                                                                                                                                                                                                                          | `conversation/`                                                         |
| `leads`                  | Contact details, status and webhook result. At most one per conversation                                                                                                                                                                                                                                                 | `lead/`                                                                 |
| `jobs`                   | The background work that is owed: leads to send to the webhook, websites to read, and vectors to make                                                                                                                                                                                                                    | `job/`                                                                  |
| `daily_counts`           | How often something happened on each day, by metric. Never deleted: at most six rows a day                                                                                                                                                                                                                               | `daily-count/`                                                          |
| `admin_users`            | The Admin account and its password hash                                                                                                                                                                                                                                                                                  | `admin-auth/`                                                           |
| `admin_sessions`         | Signed-in sessions, stored as token hashes. Expire after 7 days                                                                                                                                                                                                                                                          | `admin-auth/`                                                           |

A lead outlives its conversation: when the conversation is deleted, `conversation_id` becomes null. Deleting a lead (`DELETE /api/admin/leads/{id}`) leaves its conversation to expire as any other. The Admin API filters, searches and sorts the leads in SQL (`lead/lead-dao.ts`), before the page is cut. Search and the order by name use `toSearchText` (`common/text/search-text.ts`), which `db/database.ts` registers as an SQL function, because SQLite itself ignores case only for the letters A to Z. The export has all leads that match: `lead/lead-csv-util.ts` writes it and keeps visitors' values from running as spreadsheet formulas. The cleanup timer in `server.ts` deletes expired conversations and sessions at startup and then every hour by default.

## Who calls the server, and how

The JSON API is described in [`packages/api/openapi.json`](../packages/api/openapi.json), generated from the route schemas.

**The widget** runs on other people's websites. Its script comes from `/api/widget.js`. It keeps a conversation ID and a visitor ID in the browser's local storage, and sends both with the site token. It calls `/api/widget-config`, `/api/conversation/restore`, `/api/chat` and `/api/lead`. The site token is public, so what protects these endpoints is the list of allowed origins (CORS, which only browsers respect) and the rate limits. Each endpoint is limited per visitor address. `/api/chat` has a second, stricter limit per conversation because every message costs model time. That one counts by IDs that the caller sends, so it is the limit per address that stops a script that makes up new IDs. `clientAddress` in `common/http/rate-limit.ts` decides what the address is: the connection's, or with `JANUA_TRUST_PROXY` the one the reverse proxy reports. IPv6 addresses count per /64 network.

The answer of `/api/widget-config` is checked again in the widget (`packages/widget/src/widget-settings.ts`), and a value that cannot be used gets its default. Text on the site's colour is white or dark, whichever is easier to read (`text-color.ts`). `data-branding="off"` and `data-sources="off"` on the script tag win over the settings, but can only turn something off.

**The widget preview** is the page `/widget-preview` (`site/preview-page.ts`), which loads the same script with `data-preview`. The widget is then open and stays open, makes no requests and stores nothing. It tells the window around it that it is ready with `{ type: "janua-preview-ready" }`, and shows the settings it gets in return: `{ type: "janua-preview", settings, view }`, where `view` is `chat` or `lead-form`. `settings` also holds the title, `siteName`, which the server makes from the business name and returns to the Admin with the settings. The widget accepts such a message only from its parent window and its own origin (`packages/widget/src/preview-message.ts`). Without `data-preview` the widget does not listen to messages. This page is the only one that may be shown in a frame, and only by its own origin (`common/http/security-headers.ts`). The Admin's Website Widget page shows it in one, and sends what its form holds after every change, saved or not (`features/website-widget/widget-preview-card.tsx` in `packages/admin/src`).

**The Admin UI** is served from `/admin` by the same server and calls `/api/admin/*`. Signing in with the password sets an HTTP-only session cookie. It is `Secure` if `JANUA_PUBLIC_BASE_URL` is an `https` URL or, without that setting, if the request uses HTTPS. If an Admin API key is configured, scripts can send it instead, as `X-API-Key` or a bearer token; there is no default key. Requests that browsers mark as coming from another origin are refused first and do not count towards a limit. The accepted origins are the one the server sees in the request and that of `JANUA_PUBLIC_BASE_URL`, because behind a proxy that handles HTTPS the two differ. The guard is in `admin-auth/admin-auth-api.ts`. Other requests are limited per valid session or API key, and per address without one, so that made-up credentials do not get a limit of their own. An address that has used up its limit cannot use a valid API key either until the window ends, because that would show which key is right. Valid sessions are not affected. Login attempts count only towards their own, lower limit per address, so that other traffic from a shared address cannot block signing in. That includes the cross-site requests that the origin check cannot recognize, because the browser sends neither `Origin` nor `Sec-Fetch-Site`, such as a GET to a plain HTTP address.

**Every request** to `/api/*` may have a body of at most 100 KB (`common/http/body-limit.ts`). A larger one gets a 413 before the rate limits and before anything else reads it. If there is no `Content-Length`, the limit itself reads up to 100 KB to find out.

## The Admin UI

`packages/admin` is a single-page app. `vite build` writes it to `packages/admin/dist`, and the server serves the files from there: there is no separate web server, also not in development, where `pnpm dev` rebuilds the files after each change.

`site/site-api.ts` answers `/admin` and everything below it:

- **A file of the build** is sent as it is. Files with a hash in their name, such as the styles, may be cached for a year, because a change gives them a new name. `admin.js` has no hash and is not cached.
- **A path without a file extension**, such as `/admin/knowledge`, gets the page, `index.html`, which is not cached either. The router in the browser then decides what to show, so a page can be reloaded or bookmarked.
- **Any other path** is a 404.

```text
openapi.json ── pnpm gen:api-client ──> api-client/ ──> lib/api.ts ──> query hooks ──> pages
```

The Admin shares no code with the server. It calls the API through a client generated from `openapi.json`, which is also where its types come from. `lib/api.ts` sets the client up, and each feature wraps the calls it needs in TanStack Query hooks. Its pages read from those hooks. One query client handles what all requests have in common: it shows failures in the error bar, and returns to the sign-in page when the session has ended.

The Lead Inbox keeps its status filter, search, order and page in the address and leaves all of that work to the server. **Export CSV** is a plain link to the export with the same filter. While a lead on the page is `pending`, the page is asked for every 3 seconds, so that a failed notification shows without a reload. Such a lead can already have an error: then its line says that Janua will try again, and has no button to send it. The sidebar, which is on every page, asks for the counts of the leads every 60 seconds while the browser tab is visible, and shows how many are new.

## Configuration

`loadConfig` in `common/config/config.ts` builds one `AppConfig` at startup from:

1. **`config/agent-config.json`**, if it exists: model provider, trigger words, webhook URL, prompts, Admin password.
2. **Environment variables.** [`.env.example`](../.env.example) lists the common ones.
3. **The Admin key file**, for the Admin API key only: `admin-key` in the data directory, or the file at `JANUA_ADMIN_KEY_FILE`. `JANUA_ADMIN_API_KEY` wins over it. Without either, no API key is accepted.
4. **Defaults.**

The file wins over the environment, except for the Admin password, where `JANUA_ADMIN_PASSWORD_HASH` and then `JANUA_ADMIN_PASSWORD` win over the file. If anything is invalid, including an unknown key in the file, the server prints every problem and exits.

The default model provider is `fake`. It returns a canned reply, so development and tests need no model.

## Where to go next

[Backend structure](coding-standards/backend-structure.md) and [frontend structure](coding-standards/frontend-structure.md) say where code goes and what may import what. [Practices](coding-standards/practices.md) covers naming, errors, tests and dependencies.
