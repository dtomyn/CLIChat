# 86 — Load nothing from the internet to show the page (proposed)

**Status:** proposed, not built · **Size:** S · **Needs first:** nothing. Ground rules and how to verify:
[README](README.md).

## Intent
As someone who chose Lumen because it runs on my computer, I want opening it to contact no outside website, so that
"local" is true from the first screen and the page looks the same with no internet.

## Today
- `public/index.html` (lines 8 to 11) asks Google Fonts for two typefaces every time the page opens: Inter and
  JetBrains Mono. The comment beside it says "Segoe UI comes with Windows; Inter is only the fallback on other
  systems."
- The font lists in `public/app.css` already try the computer's own fonts first:
  `--font: 'Segoe UI Variable Text', 'Segoe UI', 'Inter', system-ui, -apple-system, sans-serif` and
  `--mono: 'Cascadia Code', 'JetBrains Mono', ui-monospace, Consolas, monospace`.
  So on Windows the downloaded fonts are normally never used, but the request to Google is still made.
- The server's security header allows those two hosts and nothing else outside (`CSP` in `server.js`:
  `style-src … https://fonts.googleapis.com` and `font-src … https://fonts.gstatic.com`).
- [61](../61-local-and-private.md) lists the Google Fonts request under Limits.
- The public tour's landing page (`tour/landing/index.html`) has the same three lines; it is a hosted page, not the
  app, and `test/tour-sanitize.test.js` uses a Google Fonts link as its example of an outside link that is kept.

## Where
Every page load. Nothing for the user to click.

## Inputs & controls
None.

## Behaviour (proposed)
- The app's page makes **no request to any host other than Lumen itself** in order to render.
- Text uses the computer's own fonts: Segoe UI on Windows, the system font elsewhere; code uses Cascadia Code,
  Consolas or the system's monospace font.
- The security header no longer names any outside host for styles or fonts.
- The tour's landing page is left as it is (see Open questions).

## Outputs
None stored.

## Acceptance criteria
- Loading `http://localhost:4317` with the browser's network panel open shows requests to `localhost` only.
- The response's `Content-Security-Policy` header contains neither `fonts.googleapis.com` nor `fonts.gstatic.com`.
- With the network disconnected, the page renders with the same fonts as when connected.
- A unit test fails if `public/index.html`, `public/app.css` or anything under `public/js/` contains `http://` or
  `https://` in a `src`, `href`, `url(` or `@import` that the page loads.
- Text and code blocks look unchanged on Windows 11 (compare a screenshot before and after in light and dark).

## Build notes
1. Delete the two `preconnect` lines, the comment and the stylesheet link from `public/index.html`.
2. In `public/app.css`, drop `'Inter'` and `'JetBrains Mono'` from `--font` and `--mono` (they would only match if
   the user happens to have them installed, which is harmless; removing them keeps the list honest).
3. In `server.js`, change the header to `style-src 'self' 'unsafe-inline'` and `font-src 'self' data:`.
4. Add the test to `test/request-guard.test.js` or a new `test/no-outside-requests.test.js` (read the three
   sources and scan them; check the header from a started server as the existing guard tests do).
5. Look at the page in `lumen-scratch`, then check the browser test for the tour still passes.
6. Remove the line from the Limits of [61](../61-local-and-private.md).

## Open questions
- **Ship the fonts with the app instead?** Not recommended: the font files would have to be added to the
  repository, which the "no new packages without asking" rule is meant to keep small, and on Windows the system font
  is the one already used.
- **The tour's landing page.** Recommended: leave it. It is a public web page, where a font request is ordinary, and
  it is not the app. If it is changed, update the example link in `test/tour-sanitize.test.js`.

## Touches
`public/index.html`, `public/app.css`, `server.js` (`CSP`), a new or extended test, `intents/61`.
