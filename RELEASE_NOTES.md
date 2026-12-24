# ClutchCast v1.0.1

This patch improves local API security, Streamer Mode privacy, replay accuracy, and the web demo.

### Security

- Require same-origin requests to the local API and validate loopback hosts. Mark API responses as non-cacheable and enforce static file boundaries.
- Update server and test dependencies. The release passed npm audit with zero reported vulnerabilities.

### Privacy

- Strengthen Streamer Mode across the UI, Share Cards, and video exports. Hide custom titles and discard late raw-mode responses after Streamer Mode is re-enabled.
- Use opaque local match IDs and migrate existing favorites and custom titles.

### Parsers and Storage

- Fix Codex token and cost accounting, duplicate turns, and per-turn EFFORT.
- Limit upload sizes, handle malformed uploads, and serialize Add Folder configuration writes.
- Tolerate corrupt lines during log detection and evaluate TOKEN BURN in a single pass.

### Demo, PWA, and Export

- Scope the service worker to the GitHub Pages deployment at /clutchcast/ and serve fonts with the app.
- Fit long titles, clean up recording resources, and keep replay and battle grids inside narrow viewports.

[Try the live demo](https://foxyzinho-boop.github.io/clutchcast/)
