export const WIDGET_PREVIEW_PATH = "/widget-preview";

/** The page that the Admin frames to show the widget. The widget gets its settings from the Admin, by `postMessage`. */
export function renderPreviewPage(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Widget preview</title>
    <style>
      body { margin: 0; min-height: 100vh; background: #eceef2; }
      @media (prefers-color-scheme: dark) { body { background: #0d111a; } }
    </style>
  </head>
  <body>
    <script src="/api/widget.js" data-preview></script>
  </body>
</html>`;
}
