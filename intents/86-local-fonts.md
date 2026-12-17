# 86 — Load nothing from the internet to show the page

## Intent
As someone who chose Lumen because it runs on my computer, I want opening it to contact no outside website, so that
"local" is true from the first screen and the page looks the same with no internet.

## Where
Every page load. Nothing for the user to click.

## Inputs & controls
None.

## Behaviour (as implemented)
- The app's page makes no request to any host other than Lumen itself in order to render. `public/index.html` has no
  font links and no `preconnect` hints.
- Text uses the computer's own fonts: `--font` and `--serif` in `public/app.css` try Segoe UI Variable, then Segoe UI,
  then the system font; `--mono` tries Cascadia Code, then the system monospace font and Consolas.
- The `Content-Security-Policy` header (`CSP` in `server.js`) allows only Lumen itself (and `data:` for inline icons
  and fonts): `style-src 'self' 'unsafe-inline'` and `font-src 'self' data:`. It names no outside host.
- The public tour's landing page (`tour/landing/index.html`) is a hosted web page, not the app, and still asks for
  Google Fonts; it was left as it was.

## Outputs
None stored.

## Acceptance criteria
- `test/no-outside-requests.test.js` › the page, its styles and its scripts never ask an outside host for anything:
  fails if `public/index.html`, `public/app.css` or anything under `public/js/` has an `http(s)://` or `//` address in
  a `src`, `href`, `url(` or `@import`.
- `test/no-outside-requests.test.js` › the Content-Security-Policy names no outside host for styles or fonts: the
  header from a started server has neither `fonts.googleapis.com` nor `fonts.gstatic.com`, and no `http(s)://` address.

## Limits
- Computers without Segoe UI (not Windows) show their own system font, so the page can look slightly different there.
- The tour's landing page still loads Google Fonts (it is a public web page, not the app).
- The generated tour copy (`site/index.html`, `site/app/*`) still carries the Google Fonts links until the next tour build.

## Source
`public/index.html`, `public/app.css` (`--font`, `--serif`, `--mono`), `server.js` (`CSP`),
`test/no-outside-requests.test.js`.
