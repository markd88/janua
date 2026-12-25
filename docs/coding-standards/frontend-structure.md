# Frontend structure

How code in `packages/admin` is organised, and where new code goes. Paths are relative to `packages/admin/src` unless they start with `packages/` or `test/`, which is `packages/admin/test/`. For how the Admin is built and served, read [the architecture overview](../architecture.md#the-admin-ui).

## Folders

| Folder                  | Holds                                                                                                                                                                                                                                                                   |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `routes/`               | Which address shows which page, and the check for a session around them                                                                                                                                                                                                 |
| `features/<name>/`      | One area of the Admin, with its page, components, hooks and schemas: `admin-login`, `first-steps`, `lead-inbox`, `business-knowledge`, `assistant`, `website-widget`, `backup`, `activity`, `system`                                                                    |
| `components/ui/`        | Basic controls in the style of shadcn/ui, built on Radix where one needs behaviour: `button`, `dialog`, `table`                                                                                                                                                         |
| `components/app-shell/` | The frame around every page: providers, sidebar, error bar, toast                                                                                                                                                                                                       |
| `components/`           | Other components that several features use: `card.tsx`, `table-pagination.tsx`, for numbers `day-bars.tsx`, `figure.tsx`, `period-filter.tsx` and `panel-content.tsx`, and for forms `form-section.tsx`, `field-error.tsx` and `form-actions.tsx`                       |
| `lib/`                  | Shared code that renders nothing: the configured API client, the query client, `use-paged-query.ts`, `use-lead-counts.ts`, `use-sources.ts`, `lead-cache.ts`, `use-resend-notification.ts`, `use-setup-status.ts`, `use-period.ts`, `format-day.ts`, `focus-heading.ts` |
| `api-client/`           | The generated API client. Never edit it                                                                                                                                                                                                                                 |
| `app.tsx` / `main.tsx`  | `app.tsx` is the whole Admin without a router, which tests render; `main.tsx` puts it on the page                                                                                                                                                                       |
| `styles.css`            | The theme. Its colours have the names that shadcn/ui components use, so a component added from there fits in                                                                                                                                                            |

**A feature has one exit, its `index.ts`.** It exports only what `routes/` needs, usually the page. Everything else in the folder can then change without looking for users elsewhere.

**Do not add other folders to `src/`, or files directly in `features/`.** Lint has no rules for the imports of code in such places, so it refuses imports from them.

**Move code to `components/` or `lib/`** only when a second feature needs it, or when it is part of the foundation that every page stands on, such as the controls in `components/ui/`. Until then, keep it in its feature. `use-auto-save.ts` could serve any form, but only one form saves by itself, so it is in `features/business-knowledge/`.

**To add a control from shadcn/ui**, copy its code into `components/ui/` by hand. The repository has no `components.json` for the shadcn command and no import aliases, so change the imports to relative paths that end in `.js`, and take `cn` from `lib/cn.js`.

**Export one component per file.** Small helpers that only this component uses can stay in its file. The files in `components/ui/` are the exception: as in shadcn/ui, one file exports all parts of a control, such as `Dialog`, `DialogContent` and `DialogTitle`.

### What lint enforces

These rules are `adminPolicies` in [`eslint.config.mjs`](../../eslint.config.mjs). They apply to `import type` too.

| Code in                    | Must not import                                             | Why                                                                          |
| -------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------- |
| any file outside a feature | a file of a feature besides its `index.ts`                  | The feature's own files stay private                                         |
| a feature                  | another feature, `routes/`                                  | A feature can be changed or removed without breaking another                 |
| `components/`              | a feature, `routes/`                                        | Shared code that depends on one feature drags it into all the others         |
| `lib/`                     | a feature, `routes/`, `components/`                         | The same, and `components/` builds on `lib/`                                 |
| any file                   | `api-client/`, except in `lib/api.ts`                       | Only `lib/api.ts` sets the client up. Elsewhere it might be used before that |
| any file                   | another folder in `src/`, or a file directly in `features/` | Lint does not know what such code may import                                 |

The other rules in this document are for review to catch.

## Server data

**Import API functions and types from `lib/api.ts`**, and do not call `fetch`. The client sends the session cookie, turns every failure into an `ApiError`, and refuses a successful answer that is not a JSON object, for example a web page from a proxy.

**Call them only inside `useQuery`, `usePagedQuery` or `useMutation`**, in a hook with a file of its own: `use-leads.ts`, `use-update-lead-status.ts`. The query client in `lib/query-client.ts` handles the outcome of every query and mutation. A request sent past it has no error message and does not notice that the session has ended.

**The types say what the server should send, not what arrived.** If a page would crash or lose data without a field, check it in the query function and throw `unreadableResponseError()`. `use-business-info.ts` does this because the form sends every field back, so a missing one would be erased. `usePagedQuery` checks that an answer has a list and its pagination, but not the fields of the entries.

**After a mutation, invalidate the queries it affects.** The hook that loads a list exports the start of its query key, such as `sourcesQueryKey`, and the mutations of that list use it. Every mutation of a lead calls `reloadLeads` in `lib/lead-cache.ts`, which also covers the counts in the sidebar and the leads that could not be sent. The business info form is an exception, see [Forms](#forms). So are the forms for the widget settings and the assistant's settings, which take over the settings that the server returns with `takeOverSaved` from `lib/take-over-saved.ts`. It keeps what was typed while the save was running, and the focus, which `reset()` with the saved settings would lose in a list. The address for leads puts the server's answer into the cache with `setQueryData`, and first cancels a load that is running, whose answer could be older.

**A mutation that can finish one of the first steps invalidates `setupStatusQueryKey`** from `lib/use-setup-status.ts` if the panel can be on the page by the time it is done, as `use-save-lead-notifications.ts` and `use-save-business-info.ts` do. The other steps need nothing: the panel asks again when its page is opened and when the merchant comes back to the browser tab.

**A mutation that sends a secret must not leave it in the cache.** TanStack Query keeps what a mutation was called with for five minutes. So do not call it with the secret: keep that in a ref, and let the mutation function take it from there once, as `use-save-lead-notifications.ts` does. `gcTime: 0` is no way out: when the component is gone while the request runs, TanStack Query sets a timer of 0 ms again and again until the answer arrives.

**Load lists whose pages the user turns with `usePagedQuery`** from `lib/use-paged-query.ts`. It handles what is easy to get wrong:

- If the next page fails to load, the current one stays on screen and can be used.
- If the page on screen no longer exists, because its last entry was deleted, the last existing page takes its place.
- If several pages are asked for in a row, the last one asked for is shown, whichever answer arrives first.
- If the query key changes, for example with a filter, the old rows stay until the new ones arrive, and `isPlaceholderData` is true meanwhile. Do not call a list empty then: the answer is that of the old filter.

**What a merchant would want back after a reload, such as a filter, is kept in the address.** `features/lead-inbox/lead-view.ts` reads it from there and gives anything unknown its default. The page of such a list is in the address too: pass it to `usePagedQuery` as `pageState`.

A conversation has pages too, but is shown as a whole. `use-conversation-messages.ts` therefore loads all its pages in one `useQuery`, and checks each with `isPage` from the same file.

## Errors and the session

- **A failed request shows its message in the error bar**, without any code in the feature. The message goes away when a request sent later succeeds. Do not add `onError` to repeat it.
- **A query that is asked for again and again by itself** sets `meta: { isPolled: true }`, as `lib/use-sources.ts` and `lib/use-lead-counts.ts` do. `usePagedQuery` sets it itself while its `refetchInterval` asks for the page again. Once it has loaded, its successes clear only the message of its own failure. Without this, polling would take the message of a failed action off the page within seconds.
- **A dialog covers the error bar, so it has to show its own failures.** Render the `error` of its hook in the dialog, as `add-faq-dialog.tsx` does. The error bar may show the message as well, and has to if the merchant can close the dialog while the request is running and needs to know that it failed. The message then says by itself what failed, as that of `use-save-lead-notifications.ts` does.
- **A save that can still be running when the merchant leaves the page** names in its message what failed, because the error bar is on another page by then, as `use-save-assistant-settings.ts` does. If the connection broke (`status` 0), do not say that the server did not do it: nobody knows.
- **If a failure should stay out of the error bar**, set `meta: { showsOwnError: true }`, as `use-conversation-messages.ts` does. The component then has to show it, because nothing else will. Only `lib/use-version.ts` shows nothing: the version is then missing from the sidebar, and nobody came for it.
- **A page of several panels shows each failure in its panel**: give the queries `showsOwnError`, which `usePagedQuery` also takes as an option, and put what they load in `PanelContent` inside a `Card`, as `features/activity/` and `features/system/` do. Then one failure does not blank the page. If such a query is polled, do not ask again before it has loaded once: `Loading...` would replace the message and its button each time.
- **A success that the page does not make obvious gets a toast**: call `showToast` from `useToast()` in the mutation's `onSuccess`.
- **Features do not handle the 401 of an expired session.** On a 401 `AUTH_INVALID`, the query client brings up the sign-in page and removes the loaded data. Only `features/admin-login/` treats a 401 differently: there it means that nobody is signed in yet, or that the password is wrong. Code that sends a request later, without a click, can ask `isSignedOut` from `lib/session.ts` first: `use-save-business-info.ts` does so to skip a save that would be refused.

The client makes an `ApiError` of everything a request can fail with, and its `message` can be shown as it is. Any other error in a query or mutation is a mistake in the Admin's own code. The query client logs it to the browser's console, and the error bar says that something went wrong in the Admin, not that the server cannot be reached. A hook that returns its `error` for a component to show passes it through `toShownError` from `lib/api-error.ts` first, as `use-add-faq.ts` does, so that the component says the same.

## Forms

Forms use React Hook Form with a zod schema.

- **Import `z` from `lib/zod.ts`**, not from `zod`. Zod's default setup tries to generate code, which the server's Content-Security-Policy forbids.
- **The schema only stops what is pointless to send**, such as an empty question. Lengths and formats are checked by the server, and its message is shown. A second copy of those limits would drift from the first. There are three exceptions. In `source-schema.ts`, a pasted text over 30,000 characters is not sent only to be refused, and an address without `http` gets a message that says what to type, not the server's `url: Invalid URL`. `widget-settings-schema.ts` has all the server's rules, because that form is long and each message has to stand under its field. When you change a rule in `packages/api/src/site/site-types.ts`, or one of the lead form in `packages/api/src/lead/lead-types.ts`, change it there too. For the same reason `assistant-settings-schema.ts` has the rules for the prompts, the trigger words and the limit of answers: change it with `packages/api/src/chat/assistant-settings-types.ts` and the placeholders in `prompt-templates.ts`. What the server refuses anyway is shown at the field that its message names.
- **A failed save keeps the form open with its text.** Close or reset it in `onSuccess`.

**The business info form saves by itself**, with `use-auto-save.ts`. Its rules protect what the merchant types, so keep them when you change it:

- One save runs at a time. Of the edits made meanwhile, only the latest is sent, because every save contains the whole form.
- The server's answer is never written into the fields. It is trimmed and may be older than what has been typed since.
- The stored info is not loaded while a save is running. A merchant who leaves the page and comes back at once would otherwise see the info from before that save.
- An edit that is still waiting is sent when the merchant leaves the page or closes the browser. It is lost if that save fails or the session has ended. When the browser closes, it can also be lost if an earlier save is still running or the text is very long (over 20,000 characters).

No other form saves by itself. Leaving the page discards what was typed there.

**A form that is longer than the screen** has `FormActions` from `components/form-actions.tsx` at its end, as the forms for the assistant's settings and the widget settings do. It keeps the buttons in view at the bottom and says there that there are unsaved changes or why they were not saved, also when a field has to be corrected, because the error bar and that field can be out of view. The error of a field that can be longer than the screen itself, such as a prompt, goes above it. The element is marked with `data-sticky-actions`: `styles.css` then keeps the focused field and the line that is typed from being hidden behind it.

## Tests

Tests are in `packages/admin/test/`: one file per feature, one for the navigation, and a few for `lib/`. Call `createFakeServer()` with the data it should hold, then `renderAdmin({ route })`, which renders the whole Admin.

```ts
const { requests } = createFakeServer({ leads: [makeLead({ name: "Ada Park" })] });
const { user } = renderAdmin({ route: "/leads" });
```

- **Find controls by role, label or visible text**, as a user would. A control that cannot be found this way usually has no name for screen readers either.
- **Check what the page shows, or what it sent** (`requests`). Do not mock components, hooks or the API client: tests that do keep passing when the parts no longer fit together.
- **Test failures too.** `failNext` makes the next request fail. `holdAnswer` in `test/hold-answer.ts` delays an answer, for what happens while a request is running.
- **Test `lib/` directly** only for cases that are hard to reach through a page, such as the order of late answers in `test/query-client.test.ts`.
- **Do not test looks**, such as class names or layout. jsdom does not lay out the page: check that in a browser.

A request that the fake server has no route for fails the test.

**`test/request-input.ts` is a copy, by hand, of the server's rules for request bodies and for the filter of the leads**, because `openapi.json` cannot say that the server trims its input. When you change one of these schemas in `packages/api`, change it there too. No check notices if you forget: the tests would go on accepting input that the server refuses.

## Checklist: use a new or changed endpoint

1. **Contract.** Change the route as described in [backend structure](backend-structure.md#checklist-add-an-endpoint), including `pnpm gen:openapi`.
2. **Client.** Run `pnpm gen:api-client` and commit the result. It contains only the paths under `/api/admin/`. CI fails if the contract or the client is out of date.
3. **Fake server.** Add the route to `test/fake-server.ts`, and the rules for its body to `test/request-input.ts`.

## Checklist: add a page

1. **Feature.** Create `features/<name>/` with `<name>-page.tsx`, and an `index.ts` that exports the page.
2. **Route.** Add it in `routes/admin-routes.tsx`, inside `RequireSession` and `AdminLayout`. The server needs no change.
3. **Navigation.** Add an entry to `navGroups` in `components/app-shell/sidebar.tsx`, and its icon to `nav-icon.tsx`.
4. **Tests.** Create `test/<name>.test.tsx`, and add the page to `test/navigation.test.tsx`.

## Checklist: add a query

1. **Hook.** Create `use-<what>.ts` in the feature, with `useQuery`, or `usePagedQuery` for a list with pages.
2. **Query key.** Export it if a mutation has to invalidate it.
3. **States.** Decide what the page shows while loading, after a failure and when there is nothing. "Nothing yet" may only appear after a successful answer, and "Loading..." has to go away after a failure, as in `lead-inbox-page.tsx`.
4. **Tests.** Cover the data, an empty answer and a failure.

## Checklist: add a form

1. **Schema.** Put it in `<what>-schema.ts` if several files use it, otherwise in the form's file.
2. **Mutation.** Create `use-<action>.ts`, which invalidates the affected queries and shows a toast.
3. **Form.** Use `useForm` with `zodResolver`, give every field a label, and disable the submit button while the mutation runs. A second click can come before the button is disabled, so also check `isMutating` before sending, as `use-add-faq.ts` does.
4. **Tests.** Check the request that is sent, and that a failed save shows the server's message and keeps the text.
