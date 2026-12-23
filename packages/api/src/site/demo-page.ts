export function renderDemoPage(siteToken: string): string {
  const escapedSiteToken = escapeHtmlAttribute(siteToken);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Welcome to Janua Spa</title>
    <style>
      body { margin: 0; min-height: 100vh; font-family: Inter, ui-sans-serif, system-ui, sans-serif; background: linear-gradient(135deg, #eef2ff, #f8fafc); color: #111827; }
      main { max-width: 900px; margin: 0 auto; padding: 80px 24px; }
      section { padding: 48px; border-radius: 32px; background: rgba(255,255,255,.82); border: 1px solid rgba(15,23,42,.08); box-shadow: 0 24px 80px rgba(15,23,42,.12); }
      ol { display: grid; gap: 16px; padding-left: 24px; font-size: 18px; line-height: 1.6; }
      a { color: #4f46e5; font-weight: 800; }
    </style>
  </head>
  <body>
    <main>
      <section>
        <h1>Welcome to Janua Spa</h1>
        <ol>
          <li><a href="/admin/knowledge">Open Business Knowledge</a> in Admin and fill in your business info so the AI knows what business it is answering for.</li>
          <li>Come back to this demo page and use the AI chat in the bottom-right corner.</li>
          <li>Try asking <strong>What spa services do you offer?</strong> or <strong>I want to book a massage</strong>, then go back to Admin to check the captured lead.</li>
        </ol>
      </section>
    </main>
    <script src="/widget.js" data-token="${escapedSiteToken}" data-base-url=""></script>
  </body>
</html>`;
}

function escapeHtmlAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
