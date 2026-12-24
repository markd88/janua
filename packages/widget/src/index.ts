import { answerLinks } from "./source-links.js";

type WidgetConfig = {
  color: string;
  position: "bottom-right" | "bottom-left";
  greeting: string;
  avatarUrl: string;
  darkMode: "auto" | "light" | "dark";
  siteName: string;
  leadForm: LeadFormConfig;
};

type LeadFormFieldKey = "name" | "email" | "phone" | "company";

type LeadFormConfig = Record<
  LeadFormFieldKey,
  {
    enabled: boolean;
    required: boolean;
    label: string;
    placeholder: string;
  }
>;

type RestoredMessage = {
  role: "user" | "assistant";
  content: string;
  sources?: unknown;
};

/** The colour of a site that has not chosen one. Must be the same as the server's default. */
const DEFAULT_COLOR = "#232B3B";
const FIRST_TOKEN_TIMEOUT_MS = 30_000;
const RETRY_DELAY_MS = 5_000;
const MAX_AUTO_RETRIES = 3;
const LEAD_SUBMITTED_USER_MESSAGE = "I just submitted the form.";
const LEAD_SUBMITTED_ASSISTANT_MESSAGE = "We received your form and will contact you soon.";
const ASSISTANT_UNAVAILABLE_MESSAGE =
  "I'm not able to answer that right now. Please leave your contact details and we'll follow up.";

class JanuaWidget {
  private readonly token: string;
  private readonly baseUrl: string;
  private readonly conversationId: string;
  private readonly visitorId: string;
  private readonly leadSubmittedKey: string;
  private config: WidgetConfig = {
    color: DEFAULT_COLOR,
    position: "bottom-right",
    greeting: "Hi! How can I help today?",
    avatarUrl: "",
    darkMode: "auto",
    siteName: "Chat with us",
    leadForm: defaultLeadFormConfig(),
  };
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

  constructor(options: { token: string; baseUrl: string; showsBranding: boolean; showsSources: boolean }) {
    this.showsBranding = options.showsBranding;
    this.showsSources = options.showsSources;
    this.token = options.token;
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
    this.conversationId = getOrCreateId(this.token, "conversationId");
    this.visitorId = getOrCreateId(this.token, "visitorId");
    this.leadSubmittedKey = `janua:${this.token}:leadSubmitted`;
    this.injectStyles();
    this.render();
    void this.boot();
  }

  private async boot(): Promise<void> {
    await this.loadConfig().catch(() => undefined);
    await this.restoreConversation();
  }

  private async loadConfig(): Promise<void> {
    const response = await fetch(`${this.baseUrl}/api/widget-config?siteToken=${encodeURIComponent(this.token)}`);
    if (!response.ok) return;
    this.config = { ...this.config, ...(await response.json()) };
    const hasOwnColor = this.config.color.toUpperCase() !== DEFAULT_COLOR;
    // The default colour is dark, so it gives way to a light one on a dark panel. A site's own colour is kept as it is.
    this.root.classList.toggle("janua-widget--own-color", hasOwnColor);
    if (hasOwnColor) this.root.style.setProperty("--janua-color", this.config.color);
    this.root.classList.toggle("janua-widget--left", this.config.position === "bottom-left");
    this.root.classList.toggle("janua-widget--light", this.config.darkMode === "light");
    this.root.classList.toggle("janua-widget--dark", this.config.darkMode === "dark");
    this.root.querySelector(".janua-widget__title")!.textContent = this.config.siteName;
    this.root.querySelector(".janua-widget__mark")!.textContent = [...this.config.siteName.trim()][0]?.toUpperCase() ?? "";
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
      this.addMessage("assistant", this.config.greeting);
      return;
    }

    const body = (await response.json()) as { messages: RestoredMessage[] };
    if (body.messages.length === 0) {
      this.addMessage("assistant", this.config.greeting);
      return;
    }

    for (const message of body.messages) {
      const bubble = this.addMessage(message.role, message.content);
      if (message.role === "assistant") this.showSources(bubble, message);
    }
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
      void this.sendMessage();
    });
  }

  private open(): void {
    this.root.querySelector<HTMLElement>(".janua-widget__panel")!.hidden = false;
    this.root.querySelector<HTMLElement>(".janua-widget__launcher")!.hidden = true;
    // A hidden list cannot scroll, so messages that arrived while the panel was closed left it at the top.
    this.scrollToBottom();
    window.setTimeout(() => {
      document.addEventListener("pointerdown", this.handleOutsidePointerDown);
    }, 0);
    this.input.focus();
  }

  private close(): void {
    this.root.querySelector<HTMLElement>(".janua-widget__panel")!.hidden = true;
    this.root.querySelector<HTMLElement>(".janua-widget__launcher")!.hidden = false;
    document.removeEventListener("pointerdown", this.handleOutsidePointerDown);
  }

  private async sendMessage(): Promise<void> {
    const message = this.input.value.trim();
    if (!message) return;
    this.input.value = "";
    this.setSending(true);
    this.addMessage("user", message);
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
        if (event.event === "error") {
          throw new Error(
            safeJson<{ message: string }>(event.data, {
            message: "The AI service is unavailable.",
            }).message,
          );
        }
      }
      if (!content.trim()) {
        assistantBubble.removeAttribute("aria-label");
        assistantBubble.textContent = `I can help you learn about ${this.config.siteName}. What would you like to know?`;
      }
    } catch (error) {
      if (isAbortError(error)) {
        assistantBubble.removeAttribute("aria-label");
        assistantBubble.textContent = ASSISTANT_UNAVAILABLE_MESSAGE;
        this.showLeadForm(message);
        return;
      }
      await this.retryOrFail(message, assistantBubble, attempt);
    } finally {
      window.clearTimeout(timeout);
    }
  }

  private async retryOrFail(message: string, assistantBubble: HTMLDivElement, attempt: number): Promise<void> {
    // The links of an answer that is being asked for again must not stay under what replaces it.
    this.showSources(assistantBubble, { content: "" });
    if (attempt >= MAX_AUTO_RETRIES) {
      assistantBubble.removeAttribute("aria-label");
      assistantBubble.textContent = ASSISTANT_UNAVAILABLE_MESSAGE;
      this.showLeadForm(message);
      return;
    }
    this.showTypingIndicator(assistantBubble);
    await delay(RETRY_DELAY_MS);
    this.showTypingIndicator(assistantBubble);
    await this.streamAssistant(message, assistantBubble, attempt + 1);
  }

  /** Lists the pages an answer came from under its bubble, in place of any that were listed there. */
  private showSources(bubble: HTMLDivElement, answer: { content: string; sources?: unknown }): void {
    if (bubble.nextElementSibling?.classList.contains("janua-widget__sources")) bubble.nextElementSibling.remove();
    const links = this.showsSources ? answerLinks(answer) : [];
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
    if (this.hasSubmittedLead()) return;
    this.root.querySelector(".janua-widget__lead-form")?.remove();
    const form = document.createElement("form");
    form.className = "janua-widget__lead-form";
    const title = document.createElement("strong");
    title.textContent = "How can we reach you?";
    const note = document.createElement("p");
    note.textContent = "We only use this to follow up on your request.";
    form.append(title, note);
    for (const key of leadFormFieldKeys()) {
      const field = this.config.leadForm[key];
      if (!field.enabled) continue;
      const label = document.createElement("label");
      label.className = "janua-widget__lead-field";
      const labelText = document.createElement("span");
      labelText.textContent = `${field.label}${field.required ? " *" : ""}`;
      const input = document.createElement("input");
      input.name = key;
      input.placeholder = field.placeholder;
      input.required = field.required;
      if (key === "email") input.type = "email";
      input.setAttribute("aria-label", field.label);
      label.append(labelText, input);
      form.appendChild(label);
    }
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.textContent = "Send my details";
    form.appendChild(submit);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const data = new FormData(form);
      void this.submitLead({
        name: String(data.get("name") ?? ""),
        email: String(data.get("email") ?? ""),
        phone: String(data.get("phone") ?? ""),
        company: String(data.get("company") ?? ""),
        message,
      });
      form.remove();
    });
    this.messages.appendChild(form);
    this.scrollToBottom();
  }

  private async submitLead(input: { name: string; email: string; phone?: string; company?: string; message: string }): Promise<void> {
    const response = await fetch(`${this.baseUrl}/api/lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...input,
        conversationId: this.conversationId,
        visitorId: this.visitorId,
        siteToken: this.token,
      }),
    });
    if (response.ok) {
      this.markLeadSubmitted();
    }
    if (response.ok) {
      this.addMessage("user", LEAD_SUBMITTED_USER_MESSAGE);
      this.addMessage("assistant", LEAD_SUBMITTED_ASSISTANT_MESSAGE);
      return;
    }
    this.addMessage("assistant", "Sorry, we could not save that lead.");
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
        --janua-panel: #ffffff; --janua-text: #151d2e; --janua-text-2: #5c6577; --janua-text-3: #969eae;
        --janua-fill: #f1f2f8; --janua-line: rgba(52, 62, 92, .1); --janua-line-strong: rgba(52, 62, 92, .2);
        position: fixed; right: 20px; bottom: 20px; z-index: 2147483647; color: var(--janua-text);
        font: 14.5px/21px Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased;
      }
      .janua-widget--own-color { --janua-on-color: #ffffff; }
      .janua-widget--dark {
        --janua-panel: #161c29; --janua-text: #f1f3f8; --janua-text-2: #a4acbb; --janua-text-3: #7a8394;
        --janua-fill: #232b3b; --janua-line: rgba(200, 208, 228, .12); --janua-line-strong: rgba(200, 208, 228, .24);
      }
      .janua-widget--dark:not(.janua-widget--own-color) { --janua-color: #eef0f6; --janua-on-color: #151d2e; }
      @media (prefers-color-scheme: dark) {
        .janua-widget:not(.janua-widget--light) {
          --janua-panel: #161c29; --janua-text: #f1f3f8; --janua-text-2: #a4acbb; --janua-text-3: #7a8394;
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
      .janua-widget__launcher[hidden], .janua-widget__panel[hidden] { display: none !important; }
      .janua-widget__launcher { display: inline-flex; align-items: center; gap: 9px; height: 48px; padding: 0 18px 0 14px; border: 0; border-radius: 999px; background: var(--janua-color); color: var(--janua-on-color); font-size: 15px; font-weight: 550; cursor: pointer; box-shadow: 0 8px 24px rgba(21, 29, 46, .22); transition: transform 160ms ease, box-shadow 160ms ease; }
      .janua-widget__launcher:hover { transform: translateY(-1px); box-shadow: 0 12px 28px rgba(21, 29, 46, .26); }
      .janua-widget__launcher svg { width: 20px; height: 20px; stroke-width: 1.8; }
      .janua-widget__launcher:focus-visible, .janua-widget__close:focus-visible, .janua-widget__send:focus-visible, .janua-widget__lead-form button:focus-visible { outline: 2px solid #2f6ae6; outline-offset: 2px; }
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
      .janua-widget__send:disabled, .janua-widget__input:disabled { opacity: .55; cursor: not-allowed; }
      .janua-widget__branding { display: block; padding-top: 8px; color: var(--janua-text-3); font-size: 11.5px; line-height: 14px; text-align: center; text-decoration: none; }
      .janua-widget__branding:hover { color: var(--janua-text-2); }
      .janua-widget__lead-form { display: grid; align-self: stretch; gap: 10px; padding: 14px; border: 1px solid var(--janua-line); border-radius: 14px; box-shadow: 0 1px 2px rgba(52, 62, 92, .05); }
      .janua-widget__lead-form strong { font-size: 14.5px; font-weight: 600; }
      .janua-widget__lead-form p { margin-top: -6px; color: var(--janua-text-2); font-size: 13px; line-height: 18px; }
      .janua-widget__lead-field { display: grid; gap: 4px; color: var(--janua-text-2); font-size: 12.5px; font-weight: 500; line-height: 16px; }
      .janua-widget__lead-form input { width: 100%; height: 36px; padding: 0 10px; border: 1px solid var(--janua-line-strong); border-radius: 9px; outline: 0; background: transparent; color: var(--janua-text); }
      .janua-widget__lead-form input:focus { border-color: #2f6ae6; box-shadow: 0 0 0 3px rgba(47, 106, 230, .16); }
      .janua-widget__lead-form button { height: 38px; border: 0; border-radius: 9px; background: var(--janua-color); color: var(--janua-on-color); font-weight: 550; cursor: pointer; }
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

function leadFormFieldKeys(): LeadFormFieldKey[] {
  return ["name", "phone", "email", "company"];
}

function defaultLeadFormConfig(): LeadFormConfig {
  return {
    name: { enabled: true, required: true, label: "Name", placeholder: "Your name" },
    phone: { enabled: true, required: false, label: "Phone", placeholder: "Phone number" },
    email: { enabled: true, required: false, label: "Email", placeholder: "you@example.com" },
    company: { enabled: false, required: false, label: "Company", placeholder: "Company name" },
  };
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
