import {
  changedLeadForm,
  leadFormFields,
  missingLeadField,
  readLeadAnswer,
  type LeadAnswer,
  type LeadFormField,
  type LeadFormValues,
} from "./lead-form.js";
import { readPreviewMessage, type PreviewMessage } from "./preview-message.js";
import { answerLinks } from "./source-links.js";
import { textColorOn } from "./text-color.js";
import { DEFAULT_WIDGET_CONFIG, readWidgetSettings } from "./widget-settings.js";

type RestoredMessage = {
  role: "user" | "assistant";
  content: string;
  sources?: unknown;
};

/** A lead form that is on the page. */
type DrawnLeadForm = {
  element: HTMLFormElement;
  fields: LeadFormField[];
  inputs: Map<LeadFormField["key"], HTMLInputElement>;
  submit: HTMLButtonElement;
  error: HTMLDivElement;
  /** The visitor's message that led to the form. */
  message: string;
};

const FIRST_TOKEN_TIMEOUT_MS = 30_000;
const RETRY_DELAY_MS = 5_000;
const MAX_AUTO_RETRIES = 3;
const LEAD_SUBMITTED_USER_MESSAGE = "I just submitted the form.";
const LEAD_SUBMITTED_ASSISTANT_MESSAGE = "We received your form and will contact you soon.";
const ASSISTANT_UNAVAILABLE_MESSAGE =
  "I'm not able to answer that right now. Please leave your contact details and we'll follow up.";
const PREVIEW_REPLY = "This is a preview. Visitors get real answers on your website.";
const PREVIEW_LEAD_REPLY = "This is a preview. The form was not sent.";

class JanuaWidget {
  private readonly token: string;
  private readonly baseUrl: string;
  private readonly conversationId: string;
  private readonly visitorId: string;
  private readonly leadSubmittedKey: string;
  private config = DEFAULT_WIDGET_CONFIG;
  private root!: HTMLDivElement;
  private messages!: HTMLDivElement;
  private input!: HTMLInputElement;
  private sendButton!: HTMLButtonElement;
  private readonly handleOutsidePointerDown = (event: PointerEvent): void => {
    if (!this.root.contains(event.target as Node)) {
      this.close();
    }
  };

  private readonly showsBranding: boolean;

  private readonly showsSources: boolean;

  /** Shows the settings that the Admin sends, without the network, the browser's storage or a way to close it. */
  private readonly isPreview: boolean;

  constructor(options: {
    token: string;
    baseUrl: string;
    showsBranding: boolean;
    showsSources: boolean;
    isPreview: boolean;
  }) {
    this.showsBranding = options.showsBranding;
    this.showsSources = options.showsSources;
    this.isPreview = options.isPreview;
    this.token = options.token;
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
    this.conversationId = this.isPreview ? "" : getOrCreateId(this.token, "conversationId");
    this.visitorId = this.isPreview ? "" : getOrCreateId(this.token, "visitorId");
    this.leadSubmittedKey = `janua:${this.token}:leadSubmitted`;
    this.injectStyles();
    this.render();
    if (this.isPreview) this.startPreview();
    else void this.boot();
  }

  private async boot(): Promise<void> {
    await this.loadConfig().catch(() => undefined);
    await this.restoreConversation();
  }

  private startPreview(): void {
    this.showPanel(true);
    this.showPreview({ settings: this.config, view: "chat" });
    const page = { origin: window.location.origin, parent: window.parent };
    window.addEventListener("message", (event) => {
      const message = readPreviewMessage(event, page);
      if (message) this.showPreview(message);
    });
    window.parent.postMessage({ type: "janua-preview-ready" }, page.origin);
  }

  private showPreview({ settings, view }: PreviewMessage): void {
    this.config = settings;
    this.applyConfig();
    this.messages.replaceChildren();
    this.input.value = "";
    this.showGreeting();
    if (view === "lead-form") this.showLeadForm("");
  }

  private async loadConfig(): Promise<void> {
    const response = await fetch(`${this.baseUrl}/api/widget-config?siteToken=${encodeURIComponent(this.token)}`);
    if (!response.ok) return;
    this.config = readWidgetSettings(await response.json());
    this.applyConfig();
  }

  private applyConfig(): void {
    const { color, position, darkMode, siteName, showBranding } = this.config;
    const hasOwnColor = color.toUpperCase() !== DEFAULT_WIDGET_CONFIG.color;
    // The default colour is dark, so it gives way to a light one on a dark panel. A site's own colour is kept as it is.
    this.root.classList.toggle("janua-widget--own-color", hasOwnColor);
    // Null removes the property: a preview can go back to the default colour.
    this.root.style.setProperty("--janua-color", hasOwnColor ? color : null);
    this.root.style.setProperty("--janua-on-color", hasOwnColor ? textColorOn(color) : null);
    this.root.classList.toggle("janua-widget--left", position === "bottom-left");
    this.root.classList.toggle("janua-widget--light", darkMode === "light");
    this.root.classList.toggle("janua-widget--dark", darkMode === "dark");
    this.root.querySelector(".janua-widget__title")!.textContent = siteName;
    this.root.querySelector(".janua-widget__mark")!.textContent = [...siteName][0]?.toUpperCase() ?? "";
    const branding = this.root.querySelector<HTMLElement>(".janua-widget__branding");
    // Absent when the script tag turns it off.
    if (branding) branding.hidden = !showBranding;
  }

  private async restoreConversation(): Promise<void> {
    const response = await fetch(`${this.baseUrl}/api/conversation/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        conversationId: this.conversationId,
        visitorId: this.visitorId,
        siteToken: this.token,
      }),
    });

    if (!response.ok) {
      this.showGreeting();
      return;
    }

    const body = (await response.json()) as { messages: RestoredMessage[] };
    if (body.messages.length === 0) {
      this.showGreeting();
      return;
    }

    for (const message of body.messages) {
      const bubble = this.addMessage(message.role, message.content);
      if (message.role === "assistant") this.showSources(bubble, message);
    }
  }

  /** The first words, with the suggested questions if the visitor has not written anything yet. */
  private showGreeting(): void {
    this.addMessage("assistant", this.config.greeting);
    const hasVisitorMessage = this.messages.querySelector(".janua-widget__message--user") !== null;
    if (hasVisitorMessage || this.config.suggestedQuestions.length === 0) return;
    const row = document.createElement("div");
    row.className = "janua-widget__questions";
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", "Suggested questions");
    for (const question of this.config.suggestedQuestions) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = question;
      button.addEventListener("click", () => void this.sendMessage(question), { once: true });
      row.appendChild(button);
    }
    this.messages.appendChild(row);
    this.scrollToBottom();
  }

  private render(): void {
    this.root = document.createElement("div");
    this.root.className = "janua-widget";
    this.root.innerHTML = `
      <button class="janua-widget__launcher" aria-label="Open chat">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4 3.5V16a2 2 0 0 1-2-2z" />
        </svg>
        <span>Chat with us</span>
      </button>
      <div class="janua-widget__panel" role="dialog" aria-label="Chat" hidden>
        <div class="janua-widget__header">
          <span class="janua-widget__mark" aria-hidden="true">C</span>
          <div class="janua-widget__identity">
            <strong class="janua-widget__title">Chat with us</strong>
            <span class="janua-widget__subtitle">Usually replies in seconds</span>
          </div>
          <button class="janua-widget__close" aria-label="Close chat">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <div class="janua-widget__messages"></div>
        <div class="janua-widget__footer">
          <form class="janua-widget__composer">
            <input class="janua-widget__input" placeholder="Ask a question..." aria-label="Your message" />
            <button class="janua-widget__send" type="submit" aria-label="Send message">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
            </button>
          </form>
          ${
            this.showsBranding
              ? `<a class="janua-widget__branding" href="https://github.com/markd88/janua" target="_blank" rel="noopener noreferrer">Powered by Janua</a>`
              : ""
          }
        </div>
      </div>
    `;
    document.body.appendChild(this.root);
    this.messages = this.root.querySelector(".janua-widget__messages")!;
    this.input = this.root.querySelector(".janua-widget__input")!;
    this.sendButton = this.root.querySelector(".janua-widget__send")!;
    this.root.querySelector(".janua-widget__launcher")!.addEventListener("click", () => this.open());
    this.root.querySelector(".janua-widget__close")!.addEventListener("click", () => this.close());
    this.root.querySelector(".janua-widget__composer")!.addEventListener("submit", (event) => {
      event.preventDefault();
      const message = this.input.value.trim();
      if (!message) return;
      this.input.value = "";
      void this.sendMessage(message);
    });
  }

  private open(): void {
    this.showPanel(true);
    // A hidden list cannot scroll, so messages that arrived while the panel was closed left it at the top.
    this.scrollToBottom();
    window.setTimeout(() => {
      document.addEventListener("pointerdown", this.handleOutsidePointerDown);
    }, 0);
    this.input.focus();
  }

  private close(): void {
    if (this.isPreview) return;
    this.showPanel(false);
    document.removeEventListener("pointerdown", this.handleOutsidePointerDown);
  }

  /** Shows either the panel or the launcher. */
  private showPanel(isOpen: boolean): void {
    this.root.querySelector<HTMLElement>(".janua-widget__panel")!.hidden = !isOpen;
    this.root.querySelector<HTMLElement>(".janua-widget__launcher")!.hidden = isOpen;
  }

  private async sendMessage(message: string): Promise<void> {
    this.messages.querySelector(".janua-widget__questions")?.remove();
    this.setSending(true);
    this.addMessage("user", message);
    if (this.isPreview) {
      this.addMessage("assistant", PREVIEW_REPLY);
      this.setSending(false);
      return;
    }
    const assistantBubble = this.addTypingMessage();

    try {
      await this.streamAssistant(message, assistantBubble);
    } finally {
      this.setSending(false);
    }
  }

  private async streamAssistant(message: string, assistantBubble: HTMLDivElement, attempt = 0): Promise<void> {
    const controller = new AbortController();
    let receivedFirstToken = false;
    const timeout = window.setTimeout(() => {
      if (!receivedFirstToken) controller.abort("first-token-timeout");
    }, FIRST_TOKEN_TIMEOUT_MS);

    try {
      const response = await fetch(`${this.baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          conversationId: this.conversationId,
          visitorId: this.visitorId,
          siteToken: this.token,
          message,
        }),
      });

      if (!response.ok || !response.body) {
        await this.retryOrFail(message, assistantBubble, attempt);
        return;
      }

      let content = "";
      let isComplete = false;
      for await (const event of readSSE(response.body)) {
        if (event.event === "token") {
          if (!receivedFirstToken) {
            assistantBubble.removeAttribute("aria-label");
            assistantBubble.textContent = "";
            receivedFirstToken = true;
          }
          const token = safeJson<{ content: string }>(event.data, { content: "" }).content;
          content += token;
          assistantBubble.textContent += token;
          this.scrollToBottom();
        }
        if (event.event === "sources") {
          const { sources } = safeJson<{ sources?: unknown }>(event.data, {});
          this.showSources(assistantBubble, { content, sources });
        }
        if (event.event === "lead") {
          this.showLeadForm(message);
        }
        if (event.event === "done") {
          isComplete = true;
          // Nothing after it counts, also not a connection that breaks.
          break;
        }
        if (event.event === "error") {
          // The answer broke off. Each attempt is paid for, and the merchant's daily limit does not count it.
          if (content) {
            this.showUnavailable(message, assistantBubble);
            return;
          }
          throw new Error(
            safeJson<{ message: string }>(event.data, {
            message: "The AI service is unavailable.",
            }).message,
          );
        }
      }
      // As when the connection is cut: half an answer must not look like a whole one.
      if (!isComplete) throw new Error("The answer ended too early");
      if (!content.trim()) {
        assistantBubble.removeAttribute("aria-label");
        assistantBubble.textContent = `I can help you learn about ${this.config.siteName}. What would you like to know?`;
      }
    } catch (error) {
      if (isAbortError(error)) {
        this.showUnavailable(message, assistantBubble);
        return;
      }
      await this.retryOrFail(message, assistantBubble, attempt);
    } finally {
      window.clearTimeout(timeout);
    }
  }

  private async retryOrFail(message: string, assistantBubble: HTMLDivElement, attempt: number): Promise<void> {
    if (attempt >= MAX_AUTO_RETRIES) {
      this.showUnavailable(message, assistantBubble);
      return;
    }
    this.removeSources(assistantBubble);
    this.showTypingIndicator(assistantBubble);
    await delay(RETRY_DELAY_MS);
    this.showTypingIndicator(assistantBubble);
    await this.streamAssistant(message, assistantBubble, attempt + 1);
  }

  /** In place of the answer, and of any part of it that has arrived. */
  private showUnavailable(message: string, assistantBubble: HTMLDivElement): void {
    this.removeSources(assistantBubble);
    assistantBubble.removeAttribute("aria-label");
    assistantBubble.textContent = ASSISTANT_UNAVAILABLE_MESSAGE;
    this.showLeadForm(message);
  }

  /** The links of an answer must not stay under what replaces it. */
  private removeSources(bubble: HTMLDivElement): void {
    if (bubble.nextElementSibling?.classList.contains("janua-widget__sources")) bubble.nextElementSibling.remove();
  }

  /** Lists the pages an answer came from under its bubble, in place of any that were listed there. */
  private showSources(bubble: HTMLDivElement, answer: { content: string; sources?: unknown }): void {
    this.removeSources(bubble);
    const links = this.showsSources && this.config.showSources ? answerLinks(answer) : [];
    if (links.length === 0) return;
    const row = document.createElement("div");
    row.className = "janua-widget__sources";
    row.append("Sources: ");
    for (const [index, { url, title }] of links.entries()) {
      if (index > 0) row.append(" · ");
      const link = document.createElement("a");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = title;
      row.appendChild(link);
    }
    bubble.after(row);
    this.scrollToBottom();
  }

  private showLeadForm(message: string): void {
    if (!this.isPreview && this.hasSubmittedLead()) return;
    // A form that is already there stays, with what the visitor typed: it goes below the new answer.
    const drawn = this.root.querySelector(".janua-widget__lead-form");
    if (drawn) {
      this.messages.appendChild(drawn);
      this.scrollToBottom();
      return;
    }
    const form = this.createLeadForm(message, leadFormFields(this.config.leadForm));
    this.messages.appendChild(form.element);
    this.scrollToBottom();
  }

  private createLeadForm(message: string, fields: LeadFormField[], values: LeadFormValues = {}): DrawnLeadForm {
    const element = document.createElement("form");
    element.className = "janua-widget__lead-form";
    const title = document.createElement("strong");
    title.textContent = "How can we reach you?";
    const note = document.createElement("p");
    note.textContent = "We only use this to follow up on your request.";
    element.append(title, note);
    const inputs: DrawnLeadForm["inputs"] = new Map();
    for (const { key, required, label: name, placeholder } of fields) {
      const label = document.createElement("label");
      label.className = "janua-widget__lead-field";
      const labelText = document.createElement("span");
      labelText.textContent = `${name}${required ? " *" : ""}`;
      const input = document.createElement("input");
      input.name = key;
      input.placeholder = placeholder;
      input.required = required;
      if (key === "email") input.type = "email";
      input.value = values[key] ?? "";
      input.setAttribute("aria-label", name);
      inputs.set(key, input);
      label.append(labelText, input);
      element.appendChild(label);
    }
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.textContent = "Send my details";
    const error = document.createElement("div");
    error.className = "janua-widget__lead-error";
    error.setAttribute("role", "alert");
    element.append(submit, error);
    const form = { element, fields, inputs, submit, error, message };
    element.addEventListener("submit", (event) => {
      event.preventDefault();
      if (this.isPreview) {
        submit.disabled = true;
        this.addMessage("assistant", PREVIEW_LEAD_REPLY);
        return;
      }
      void this.submitLead(form);
    });
    return form;
  }

  private async submitLead(form: DrawnLeadForm): Promise<void> {
    form.error.textContent = "";
    const values: LeadFormValues = {};
    for (const [key, input] of form.inputs) values[key] = input.value.trim();
    const missing = missingLeadField(form.fields, values);
    if (missing) {
      this.showLeadError(form, `${missing.label} is required`);
      form.inputs.get(missing.key)?.focus();
      return;
    }

    form.submit.disabled = true;
    try {
      const answer = await this.sendLead(values, form.message);
      if (answer.type === "saved") {
        form.element.remove();
        this.markLeadSubmitted();
        this.addMessage("user", LEAD_SUBMITTED_USER_MESSAGE);
        this.addMessage("assistant", LEAD_SUBMITTED_ASSISTANT_MESSAGE);
        return;
      }
      this.showLeadError(form, answer.message);
      if (answer.type === "refused") await this.updateLeadForm(form, answer.message);
    } finally {
      form.submit.disabled = false;
    }
  }

  private async sendLead(values: LeadFormValues, message: string): Promise<LeadAnswer> {
    try {
      const response = await fetch(`${this.baseUrl}/api/lead`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...values,
          message,
          conversationId: this.conversationId,
          visitorId: this.visitorId,
          siteToken: this.token,
        }),
      });
      return readLeadAnswer(response.status, await response.json().catch(() => undefined));
    } catch {
      return readLeadAnswer(undefined, undefined);
    }
  }

  /** The merchant may have changed the form since it was drawn: then the visitor gets the new one. */
  private async updateLeadForm(form: DrawnLeadForm, errorMessage: string): Promise<void> {
    await this.loadConfig().catch(() => undefined);
    // Read only now: the visitor can type while the settings load.
    const typed = Object.fromEntries([...form.inputs].map(([key, input]) => [key, input.value]));
    const changed = changedLeadForm(form.fields, leadFormFields(this.config.leadForm), typed);
    if (!changed) return;
    const newForm = this.createLeadForm(form.message, changed.fields, changed.values);
    form.element.replaceWith(newForm.element);
    this.showLeadError(newForm, errorMessage);
  }

  private showLeadError(form: DrawnLeadForm, message: string): void {
    form.error.textContent = message;
    form.error.scrollIntoView({ block: "nearest" });
  }

  private hasSubmittedLead(): boolean {
    return localStorage.getItem(this.leadSubmittedKey) === "true";
  }

  private markLeadSubmitted(): void {
    localStorage.setItem(this.leadSubmittedKey, "true");
  }

  private addMessage(role: "user" | "assistant", content: string): HTMLDivElement {
    const bubble = document.createElement("div");
    bubble.className = `janua-widget__message janua-widget__message--${role}`;
    bubble.textContent = content;
    this.messages.appendChild(bubble);
    this.scrollToBottom();
    return bubble;
  }

  private addTypingMessage(): HTMLDivElement {
    const bubble = document.createElement("div");
    bubble.className = "janua-widget__message janua-widget__message--assistant";
    this.showTypingIndicator(bubble);
    this.messages.appendChild(bubble);
    this.scrollToBottom();
    return bubble;
  }

  private showTypingIndicator(bubble: HTMLDivElement): void {
    bubble.setAttribute("aria-label", "Assistant is typing");
    bubble.innerHTML = `<span class="janua-widget__loader" aria-hidden="true"><span></span><span></span><span></span></span>`;
    this.scrollToBottom();
  }

  private setSending(isSending: boolean): void {
    this.input.disabled = isSending;
    this.sendButton.disabled = isSending;
    // A disabled field loses the focus. Give it back, unless the visitor has moved on to something else.
    if (!isSending && document.activeElement === document.body) this.input.focus();
  }

  private scrollToBottom(): void {
    this.messages.scrollTop = this.messages.scrollHeight;
  }

  private injectStyles(): void {
    if (document.getElementById("janua-widget-styles")) return;
    const style = document.createElement("style");
    style.id = "janua-widget-styles";
    style.textContent = `
      .janua-widget {
        --janua-color: #232b3b; --janua-on-color: #ffffff;
        --janua-panel: #ffffff; --janua-text: #151d2e; --janua-text-2: #5c6577; --janua-text-3: #969eae; --janua-error: #b3261e;
        --janua-fill: #f1f2f8; --janua-line: rgba(52, 62, 92, .1); --janua-line-strong: rgba(52, 62, 92, .2);
        position: fixed; right: 20px; bottom: 20px; z-index: 2147483647; color: var(--janua-text);
        font: 14.5px/21px Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased;
      }
      .janua-widget--dark {
        --janua-panel: #161c29; --janua-text: #f1f3f8; --janua-text-2: #a4acbb; --janua-text-3: #7a8394; --janua-error: #f2a19a;
        --janua-fill: #232b3b; --janua-line: rgba(200, 208, 228, .12); --janua-line-strong: rgba(200, 208, 228, .24);
      }
      .janua-widget--dark:not(.janua-widget--own-color) { --janua-color: #eef0f6; --janua-on-color: #151d2e; }
      @media (prefers-color-scheme: dark) {
        .janua-widget:not(.janua-widget--light) {
          --janua-panel: #161c29; --janua-text: #f1f3f8; --janua-text-2: #a4acbb; --janua-text-3: #7a8394; --janua-error: #f2a19a;
          --janua-fill: #232b3b; --janua-line: rgba(200, 208, 228, .12); --janua-line-strong: rgba(200, 208, 228, .24);
        }
        .janua-widget:not(.janua-widget--light):not(.janua-widget--own-color) { --janua-color: #eef0f6; --janua-on-color: #151d2e; }
      }
      /* A page's own rules for links, forms and paragraphs must not reach into the widget. */
      .janua-widget, .janua-widget * { box-sizing: border-box; margin: 0; letter-spacing: normal; text-transform: none; }
      .janua-widget a { font-weight: 400; }
      .janua-widget button, .janua-widget input { font: inherit; }
      .janua-widget svg { fill: none; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; }
      .janua-widget--left { left: 20px; right: auto; }
      .janua-widget__launcher[hidden], .janua-widget__panel[hidden], .janua-widget__branding[hidden] { display: none !important; }
      .janua-widget__launcher { display: inline-flex; align-items: center; gap: 9px; height: 48px; padding: 0 18px 0 14px; border: 0; border-radius: 999px; background: var(--janua-color); color: var(--janua-on-color); font-size: 15px; font-weight: 550; cursor: pointer; box-shadow: 0 8px 24px rgba(21, 29, 46, .22); transition: transform 160ms ease, box-shadow 160ms ease; }
      .janua-widget__launcher:hover { transform: translateY(-1px); box-shadow: 0 12px 28px rgba(21, 29, 46, .26); }
      .janua-widget__launcher svg { width: 20px; height: 20px; stroke-width: 1.8; }
      .janua-widget__launcher:focus-visible, .janua-widget__close:focus-visible, .janua-widget__send:focus-visible, .janua-widget__questions button:focus-visible, .janua-widget__lead-form button:focus-visible { outline: 2px solid #2f6ae6; outline-offset: 2px; }
      .janua-widget__panel { display: flex; flex-direction: column; width: min(372px, calc(100vw - 32px)); height: 600px; max-height: calc(100vh - 40px); border-radius: 18px; overflow: hidden; background: var(--janua-panel); box-shadow: 0 0 0 1px var(--janua-line), 0 20px 56px rgba(21, 29, 46, .2); }
      .janua-widget__header { display: flex; align-items: center; gap: 10px; padding: 14px 14px 12px 16px; border-bottom: 1px solid var(--janua-line); }
      .janua-widget__mark { display: grid; place-items: center; flex: 0 0 auto; width: 32px; height: 32px; border-radius: 10px; background: var(--janua-color); color: var(--janua-on-color); font-size: 14px; font-weight: 600; }
      .janua-widget__identity { display: grid; min-width: 0; }
      .janua-widget__title { overflow: hidden; font-size: 15px; font-weight: 600; line-height: 18px; text-overflow: ellipsis; white-space: nowrap; }
      .janua-widget__subtitle { display: flex; align-items: center; gap: 5px; color: var(--janua-text-2); font-size: 12.5px; line-height: 16px; }
      .janua-widget__subtitle::before { content: ""; width: 6px; height: 6px; border-radius: 999px; background: #2a9d4b; }
      .janua-widget__close { display: grid; place-items: center; width: 32px; height: 32px; margin-left: auto; padding: 0; border: 0; border-radius: 8px; background: transparent; color: var(--janua-text-2); cursor: pointer; }
      .janua-widget__close:hover { background: var(--janua-fill); color: var(--janua-text); }
      .janua-widget__close svg { width: 16px; height: 16px; stroke-width: 1.8; }
      .janua-widget__messages { display: flex; flex: 1; flex-direction: column; gap: 8px; min-height: 0; overflow-y: auto; padding: 16px; }
      .janua-widget__message { max-width: 82%; padding: 9px 13px; border-radius: 14px; white-space: pre-wrap; overflow-wrap: anywhere; }
      .janua-widget__message--assistant { align-self: flex-start; border-bottom-left-radius: 5px; background: var(--janua-fill); }
      .janua-widget__message--user { align-self: flex-end; border-bottom-right-radius: 5px; background: var(--janua-color); color: var(--janua-on-color); }
      .janua-widget__questions { display: flex; flex-wrap: wrap; gap: 6px; }
      .janua-widget__questions button { max-width: 100%; padding: 7px 12px; border: 1px solid var(--janua-line-strong); border-radius: 14px; background: transparent; color: var(--janua-text); font-size: 13px; line-height: 18px; text-align: left; overflow-wrap: anywhere; cursor: pointer; }
      .janua-widget__questions button:hover { background: var(--janua-fill); }
      .janua-widget__sources { align-self: flex-start; max-width: 82%; margin-top: -3px; padding: 0 13px; color: var(--janua-text-3); font-size: 12px; line-height: 17px; overflow-wrap: anywhere; }
      .janua-widget__sources a { display: inline; color: var(--janua-text-2); text-decoration: none; }
      .janua-widget__sources a:hover { text-decoration: underline; }
      .janua-widget__sources a:focus-visible { outline: 2px solid #2f6ae6; outline-offset: 2px; }
      .janua-widget__footer { padding: 10px 12px 12px; }
      .janua-widget__composer { display: flex; align-items: center; gap: 6px; padding: 5px 5px 5px 12px; border: 1px solid var(--janua-line-strong); border-radius: 12px; }
      .janua-widget__composer:focus-within { border-color: #2f6ae6; box-shadow: 0 0 0 3px rgba(47, 106, 230, .16); }
      .janua-widget__input { flex: 1; min-width: 0; padding: 0; border: 0; outline: 0; background: transparent; color: var(--janua-text); }
      .janua-widget__input::placeholder, .janua-widget__lead-form input::placeholder { color: var(--janua-text-3); }
      .janua-widget__send { display: grid; place-items: center; flex: 0 0 auto; width: 34px; height: 34px; padding: 0; border: 0; border-radius: 9px; background: var(--janua-color); color: var(--janua-on-color); cursor: pointer; }
      .janua-widget__send svg { width: 16px; height: 16px; stroke-width: 2; }
      .janua-widget__send:disabled, .janua-widget__input:disabled, .janua-widget__lead-form button:disabled { opacity: .55; cursor: not-allowed; }
      .janua-widget__branding { display: block; padding-top: 8px; color: var(--janua-text-3); font-size: 11.5px; line-height: 14px; text-align: center; text-decoration: none; }
      .janua-widget__branding:hover { color: var(--janua-text-2); }
      .janua-widget__lead-form { display: grid; align-self: stretch; gap: 10px; padding: 14px; border: 1px solid var(--janua-line); border-radius: 14px; box-shadow: 0 1px 2px rgba(52, 62, 92, .05); }
      .janua-widget__lead-form strong { font-size: 14.5px; font-weight: 600; }
      .janua-widget__lead-form p { margin-top: -6px; color: var(--janua-text-2); font-size: 13px; line-height: 18px; }
      .janua-widget__lead-field { display: grid; gap: 4px; color: var(--janua-text-2); font-size: 12.5px; font-weight: 500; line-height: 16px; }
      .janua-widget__lead-form input { width: 100%; height: 36px; padding: 0 10px; border: 1px solid var(--janua-line-strong); border-radius: 9px; outline: 0; background: transparent; color: var(--janua-text); }
      .janua-widget__lead-form input:focus { border-color: #2f6ae6; box-shadow: 0 0 0 3px rgba(47, 106, 230, .16); }
      .janua-widget__lead-form button { height: 38px; border: 0; border-radius: 9px; background: var(--janua-color); color: var(--janua-on-color); font-weight: 550; cursor: pointer; }
      .janua-widget__lead-error { color: var(--janua-error); font-size: 13px; line-height: 18px; overflow-wrap: anywhere; }
      .janua-widget__lead-error:empty { display: none; }
      .janua-widget__loader { display: inline-flex; gap: 4px; padding: 6px 0; vertical-align: middle; }
      .janua-widget__loader span { width: 6px; height: 6px; border-radius: 999px; background: var(--janua-text-3); animation: janua-widget-pulse 900ms ease-in-out infinite; }
      .janua-widget__loader span:nth-child(2) { animation-delay: 120ms; }
      .janua-widget__loader span:nth-child(3) { animation-delay: 240ms; }
      @keyframes janua-widget-pulse { 0%, 80%, 100% { transform: translateY(0); opacity: .4; } 40% { transform: translateY(-3px); opacity: 1; } }
      @media (prefers-reduced-motion: reduce) {
        .janua-widget__launcher, .janua-widget__loader span { animation: none; transition: none; }
      }
      @media (max-height: 640px) {
        .janua-widget__panel { height: calc(100vh - 24px); max-height: calc(100vh - 24px); }
      }
      @media (max-width: 420px) {
        .janua-widget { left: 12px; right: 12px; bottom: 12px; text-align: right; }
        .janua-widget--left { text-align: left; }
        .janua-widget__panel { width: 100%; text-align: left; }
      }
    `;
    document.head.appendChild(style);
  }
}

async function* readSSE(stream: ReadableStream<Uint8Array>): AsyncIterable<{ event: string; data: string }> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? "";
    for (const part of parts) {
      const event = parseSSE(part);
      if (event) yield event;
    }
  }
}

function parseSSE(block: string): { event: string; data: string } | null {
  let event = "message";
  const data: string[] = [];
  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    if (line.startsWith("data:")) data.push(line.slice(5).trim());
  }
  return data.length ? { event, data: data.join("\n") } : null;
}

function safeJson<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function isAbortError(error: unknown): boolean {
  return error === "first-token-timeout" || (error instanceof DOMException && error.name === "AbortError");
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function getOrCreateId(siteToken: string, name: "conversationId" | "visitorId"): string {
  const key = `janua:${siteToken}:${name}`;
  const existing = localStorage.getItem(key);
  if (existing) return existing;
  const value = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  localStorage.setItem(key, value);
  return value;
}

const bootScript = document.currentScript as HTMLScriptElement | null;

function boot(): void {
  const script = bootScript ?? document.querySelector<HTMLScriptElement>("script[data-token][src]");
  const token = script?.dataset.token ?? "dev-site-token";
  const baseUrl = resolveBaseUrl(script);
  new JanuaWidget({
    token,
    baseUrl,
    showsBranding: script?.dataset.branding !== "off",
    showsSources: script?.dataset.sources !== "off",
    isPreview: script?.dataset.preview !== undefined,
  });
}

function resolveBaseUrl(script: HTMLScriptElement | null | undefined): string {
  const configuredBaseUrl = script?.dataset.baseUrl?.trim();
  if (configuredBaseUrl) return configuredBaseUrl;
  if (script?.src) return new URL(script.src).origin;
  return window.location.origin;
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
