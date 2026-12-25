# Using Janua

The daily work in the Admin, page by page. To install Janua, start with the [README](../README.md). For the settings on the server, see [Configuration](configuration.md).

- [Business basics and FAQ](#business-basics-and-faq)
- [Teach the assistant from your website](#teach-the-assistant-from-your-website)
- [Change how the assistant behaves](#change-how-the-assistant-behaves)
- [Customize the widget](#customize-the-widget)
- [Get told about new leads](#get-told-about-new-leads), also [by email](#want-email)
- [Work through your leads](#work-through-your-leads)
- [See how the chat is used](#see-how-the-chat-is-used), and [questions without an answer](#questions-without-an-answer)
- [See whether everything works](#see-whether-everything-works)
- [Back up](#back-up)

## Business basics and FAQ

A new installation has the details of a made-up demo business and one demo FAQ, so that you can try the chat at once. In the Admin, open `Business Knowledge` and replace every detail with your own, or empty the field: until then, visitors can get the demo's phone number and services as yours. Then replace or delete the demo FAQ, and add the questions that your customers ask most.

## Teach the assistant from your website

The assistant can answer from your own pages and texts, so you do not have to write every answer as an FAQ. The model is given the text of the pages as reference, so only add sites that you control.

In the Admin, open `Business Knowledge` and find `Sources`:

- **Add website:** enter one address. Janua reads the site in the background, and the list shows the progress.
- **Add text:** enter a title and the text, up to 30,000 characters.

Then ask a question about that content in the demo chat.

What Janua reads from a website:

- The pages in `sitemap.xml`. Without a sitemap, the pages that links from your start page lead to, up to four links away.
- Only pages on the same host, at or under the address you entered. For `https://example.com/help`, that is `/help` and the pages below it.
- Only what `robots.txt` allows to the user agent `JanuaBot`.
- Up to 50 pages per website. Set `JANUA_CRAWL_MAX_PAGES` to change this, up to 500, and [restart Janua](configuration.md#after-a-change).

What it does not read:

- Files that are not web pages, such as PDFs.
- Text that a page shows only after running JavaScript. A page with almost no other text is skipped, and the source lists it in its warnings.
- Pages behind a sign-in.
- Menus, headers, footers, sidebars and forms.
- Anything outside the `<main>` element, when a page has one, or else outside its `<article>` elements.

Janua does not read a website again by itself. After you change your site, click `Re-crawl`.

Janua refuses websites on private and local addresses, such as `localhost` or `192.168.1.10`, so that nobody can use it to look into the network that the server is in. If your own website is on such an address, set `JANUA_CRAWL_ALLOW_PRIVATE_NETWORK=true`.

How answers use this content:

- Janua searches it by the words of a question and, with Ollama or OpenAI, also by its meaning: see [Search by meaning](configuration.md#search-by-meaning). The `fake` provider searches by words only.
- FAQs still work, and they come first in what the assistant is given.
- While your business information is still the demo one, a source with content makes answers leave out the demo details and the unchanged demo FAQ. Fill in your own under `Business Knowledge`.
- Under an answer, the widget links up to three website pages that the answer was based on: pages the model was given because they match the question. A page that only shares one word with a longer question is not linked. Text sources and FAQs have no link. Add `data-sources="off"` to the widget's script tag to hide the links.

Limits:

- A source holds up to 2,000 passages (pieces of up to 1,200 characters), and all sources together up to 10,000.
- Of one website, Janua keeps at most 20 million characters of text, which only a very large one has. The source then has a warning.
- Reading a very large website can take several hundred MB of memory for a while. The chat goes on meanwhile.
- English only. Other languages, especially Chinese, Japanese and Korean, are found poorly by words.

## Change how the assistant behaves

In the Admin, open `Assistant`. You can set:

- **Daily limit:** how many messages the assistant answers on a day, 500 unless you change it. After that, visitors are asked for their contact details and see the lead form, until the count starts again at 00:00 UTC. A visitor who has already sent the form sees only the text. The page shows how many were answered today. Leave the field empty for no limit. See also [what the limit does not stop](going-live.md#what-the-limits-do-not-stop).
- **Words that bring up the lead form:** up to 50. The form also appears when the assistant sees that a visitor wants to be contacted.
- **Prompts:** the five texts that tell the assistant who it is, what it must not make up, and when to ask for contact details. Janua replaces placeholders such as `{{business_name}}`. `Reset to default` brings back the original text of a prompt.

Changes apply from the next message on, after you click `Save`. One exception: a visitor who was refused at the daily limit and repeats the same message within 30 seconds is refused again, also if you have raised the limit. What the assistant knows about your business is not here but in `Business Knowledge`.

## Customize the widget

In the Admin, open `Website Widget`. You can set:

- **Appearance:** the brand colour, the side of the page, and a light, dark or automatic theme. Text on your colour is white or dark, whichever is easier to read.
- **First message:** the greeting, and up to four suggested questions that a visitor can click instead of typing.
- **Lead form:** whether it asks for email, phone and company, and which of them are required. It always asks for a name, and for at least one of email and phone.
- **Footer:** the "Powered by Janua" line, and the links to the pages an answer was based on.

The title of the chat is the business name from `Business Knowledge`, or "Chat with us" until you have changed the demo one. The preview is the real widget and shows each change before you save it. Its answers are not real: to test those, use the demo chat.

Saved settings apply the next time a page with the widget loads. You do not have to paste the snippet again. `data-branding="off"` and `data-sources="off"` in the snippet still hide the line and the links, whatever the settings say.

### The code on your website

The same page has the code to copy. [Put it on your site](../README.md#put-it-on-your-site) says how to install it. It looks like this:

```html
<script src="https://janua.example.com/api/widget.js" data-token="your-public-site-token" defer></script>
```

`data-token` is a public site identifier, not an Admin secret. The widget infers its API base URL from the script `src`; set `data-base-url` only for custom proxy deployments. Add `data-branding="off"` to hide the "Powered by Janua" line under the chat.

## Get told about new leads

Janua can send each lead to Slack, to Discord or to another service. You need one address, a webhook URL. Treat it as a secret: whoever has it can post to your channel.

1. Get the address.
   - **Slack:** create a Slack app, turn on `Incoming Webhooks` in its settings, add a webhook for a channel and copy its URL. It starts with `https://hooks.slack.com/`.
   - **Discord:** open `Server Settings` → `Integrations` → `Webhooks` → `New Webhook`, choose the channel and click `Copy Webhook URL`.
2. In the Admin, open `Lead Inbox`, click `Notifications`, paste the address and click `Save address`.
3. Click `Send a test`.

A new address is used at once, without a restart. Janua does not show the address again after you save it, only enough to recognise it. `Remove` in the same dialog stops the messages.

The message has the visitor's name, the email, phone and company they gave, a link to the Admin, and what they wrote, up to 1,000 characters. The link starts with `JANUA_PUBLIC_BASE_URL`. A visitor's text cannot mention anyone in your channel, and links in it get no preview.

Janua sends a lead again when the same visitor changes it by submitting the form a second time. If a message cannot be delivered, the lead is still saved, and `Lead Inbox` shows the reason under it. When the receiver is down, Janua tries again by itself, five times in all over about 36 minutes. When the receiver refuses the message, for example because the address is wrong, the notification fails at once. A failed one has a `Send again` button. The page `System` lists [all that failed](#leads-that-could-not-be-sent).

Rarely, the same lead arrives twice, for example after a crash of Janua.

The formats follow the documentation of Slack and Discord; the project's own tests do not send anything to the real services.

### Want email?

Janua does not send email itself. An automation service that can receive a webhook and send an email can do it, for example Zapier, Make or n8n:

1. In that service, create a workflow that starts when a webhook receives a `POST` request with JSON, and copy the address it gives you.
2. In the Admin, open `Lead Inbox`, click `Notifications`, paste the address and click `Save address`.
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

`email`, `phone` and `company` are missing when the visitor did not give them. A test also has `"test": true`. For a service on your own machine or network, see [Leads to a service on your own network](configuration.md#leads-to-a-service-on-your-own-network).

## Work through your leads

`Lead Inbox` in the Admin has every lead, and the sidebar shows how many are new.

- **Filter, search and sort:** by status, by part of a name, email, phone number or company, and by name, date or status.
- **Export CSV:** downloads all leads that the filter and the search show, not only the page on screen. The file opens in Excel, Numbers and Google Sheets.
- **Delete:** removes one lead for good, after asking. Its conversation is kept until it expires.

In the export, a value that starts with `=`, `+`, `-` or `@` gets an apostrophe in front, so that a spreadsheet cannot run what a visitor typed as a formula. A phone number written with a `+`, such as `+1 555 0100`, is left as the visitor wrote it. If you open the file in a spreadsheet, such a number can lose its `+` or show as a sum: import the Phone column as text.

## See how the chat is used

`Activity` in the Admin, under `Monitor`, shows what visitors do and what to add to your knowledge. Choose `7 days`, `30 days` or `90 days` at the top. A day begins at 00:00 UTC, and the page says what time that is for you.

**What the numbers count, and since when**

- **Conversations and leads:** a conversation counts when a visitor sends a first message or the form, not when a page with the widget loads. A lead counts once, also if the visitor changes it later or you delete it.
- **Lead form:** `Times the form came up` counts each time that the assistant brings it up, so one visitor can count more than once. When the chat cannot be reached, the form comes up by itself, and Janua does not know of it. So there can be more leads than forms.
- **What visitors ask about most:** each answered question counts once, for the FAQ, page or text that matched it best. The page lists the ten with the most. One that you delete stays in the list, with its last name, until its counts are 90 days old.

Janua cannot count what happened before it began to. The page names the first day with numbers, and shows the days before it in grey, as `Not known`, and not as 0. Under each chart, `Show the numbers` has every day as a table.

**If there are hardly any conversations,** check that the widget is on your website and answers there: see [Put it on your site](../README.md#put-it-on-your-site). **If there are conversations but no leads,** look at the [words that bring up the lead form](#change-how-the-assistant-behaves) and at the [fields that you require](#customize-the-widget).

### Questions without an answer

The last panel lists questions of the last 30 days that Janua found nothing about in your FAQs, sources and business basics, those asked most first. "The assistant turned this away as not about your business" under a question means that the visitor got no answer but a sentence that leads back to your business. This happened at least once, and the assistant can be wrong about it. If a question is about your business, add an answer: the assistant then answers questions with the same words instead of turning them away. For each question that matters to you:

1. Click `Add an answer`. `Business Knowledge` opens with the question filled in. Correct the wording if you like, write the answer and save it.
2. Go back to `Activity` and click `Delete`. The question does not go by itself when you add an answer, because Janua cannot know that this answers it. It comes back if somebody asks it again and still nothing matches.

If the answer is in your opening hours, address or services, fill in the business basics instead. If it is on a page of your website that Janua has not read, [read the website again](#teach-the-assistant-from-your-website).

The list is a help and not a complete record:

- **A question in the list may have had an answer.** Janua looks at what the search found and not at what the assistant said.
- **A question can be missing.** A page can match without holding the answer. A message without a question mark is only seen as a question if it begins with an English word such as "what" or "do". A question that came after the daily limit is not listed. "How much is it?" is not either, because it says nothing by itself.

### What Janua stores of a question

- **Stored:** the text, up to 300 characters, the day, how often it was asked on that day, and whether the assistant turned it away. At most 200 different questions a day, of which at most 100 that the assistant turned away.
- **Not stored with it:** who asked, the conversation, the visitor's address, or the time of day.
- **Hidden before it is stored:** what looks like an email address becomes `[email]`, seven digits or more become `[number]`, and most web addresses become `[link]`. This also hides some dates, order numbers and ranges such as "1000-2000".
- **What this cannot catch:** names, street addresses, shorter numbers, numbers written with commas, such as "555,010,1234", some ways of writing an email address, such as "ada at example.com" or "ada at example dot me", and some web addresses: those without `http://` or `www.` that have an unusual ending, such as "example.museum/ada", or nothing after the ending, such as "ada.dev". If a question holds something personal, delete it.
- **For how long:** 30 days, then Janua deletes it. A question that is asked again stays until 30 days after the last time, but its count is only of the last 30 days. A [backup](backup-and-restore.md) keeps what was there when you made it.

This is apart from the conversations themselves, which Janua keeps with all that visitors wrote until 30 days after their last activity, unless that is turned off on the server. If your website has a privacy notice, check that it covers both.

## See whether everything works

`System` in the Admin, under `Monitor`, shows whether the parts behind the chat work. Janua sends no message when something fails, so look here now and then, and first when a visitor or a missing lead makes you wonder. The page has four panels. All but `Model` update by themselves every 15 seconds.

### Model

`Failed requests` counts requests to the model service, not visitors. One message can cause several, because Janua also asks the model whether a message is about your business, and whether the visitor wants to be contacted. Requests that prepare texts for the search by meaning count too. So a failed request is not always a failed answer. When the answer itself fails, the visitor is told that the assistant cannot answer right now, and gets the lead form.

| The page says                          | What to do                                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No answer in time                      | With a local model, use a smaller one or a faster machine. With a provider, look whether it reports a problem                                                                                                                                                                                                                                        |
| Refused by the model service           | Check the API key, the name of the model, and whether your quota or credit is used up. With Ollama, check that the model is installed                                                                                                                                                                                                                |
| The model service could not be reached | Check that it runs and that its address is right. If Docker Compose runs Ollama for you, `docker compose --profile ollama up -d` starts it                                                                                                                                                                                                           |
| Another error                          | Often a fault inside the service, which passes. If it goes on, look for `chat.error` in the log: `docker compose logs app`. `LlmStreamError` there means that answers broke off, or that the service [does not mark their end](upgrading.md#every-answer-fails-after-the-upgrade). `UND_ERR_SOCKET` means that the connection broke during an answer |
| The reason is not known                | Nothing. These are from before Janua recorded reasons                                                                                                                                                                                                                                                                                                |

The settings are on the server: see [Model provider](configuration.md#model-provider). After you have corrected something, ask a question in the demo chat. Failures of the past stay in the numbers, so look at whether new ones come.

**How long answers take** is counted from the visitor's message. `First words` is when the answer begins, `Complete answer` when the visitor can write again. `Half within` and `95 of 100 within` are estimates: Janua only counts how many answers took up to 1, 2, 3, 5, 8, 13, 20, 30 or 60 seconds, and shows the upper end. `Average` is exact. Only complete answers are timed, and replies that turn a question away. After 30 seconds without a first word, the widget gives up and shows the lead form. That is not a failed request, so if `First words` comes near it, choose a faster model.

### Background work

What Janua still has to do: send leads, read websites, and prepare texts for the search by meaning. `Trying again` counts what has failed at least once and is tried again by itself, so you need not do anything yet. If it stays there and `Oldest waiting for` grows, look at the reason: for leads, whether Slack, Discord or your service works, and for texts, the panel `Model`. Work that has failed for good is not in this panel: leads and websites are in the two below, and a text that could not be prepared has a warning under `Business Knowledge`. For FAQs, only the log says so. Both are still found by their words.

### Website readings

When each website was last read, and why the last reading failed. If that failed but an earlier one worked, answers go on with the earlier text. Janua does not try again by itself, nor does it notice when your website changes. To read one again, follow the link under the table to `Business Knowledge` and click `Re-crawl`.

### Leads that could not be sent

Leads that Janua has stopped trying to send to Slack, Discord or your service. They are not lost: each is in the `Lead Inbox` too, so you can call back at once.

1. **Look at the reason.** `HTTP 404`, `HTTP 403` or another number that begins with 4 mostly means that the address is wrong or no longer valid. A number that begins with 5, or a code such as `ETIMEDOUT`, means that the receiver did not work or could not be reached.
2. **Correct it.** For a wrong address, open `Lead Inbox`, click `Notifications`, save a new one and click `Send a test`. If the receiver was down, wait until it works.
3. **Click `Send again`** for each lead. One that was sent leaves the list. "The notification about this lead is being sent" means that Janua is sending it already, for example because somebody clicked in another browser tab.

`Attempts` counts since the visitor last sent the form, also those you made with `Send again`. `Not known` stands for leads from before Janua recorded this.

## Back up

In the Admin, open `Backup` and click `Download backup`. You get one file with your leads, conversations, questions without an answer, business knowledge and the settings from the Admin. [Backup and restore](backup-and-restore.md) says what else to keep, how to put a backup back, and how to make one without the Admin.
