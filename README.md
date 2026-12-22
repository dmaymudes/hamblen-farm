# Hamblen Farm

A private family site: a public landing page, and pages that open after a Google sign-in. It is static, served by GitHub Pages from `docs/` with no build step. The private information lives in Google Sheets, never here.

Only the files in `docs/` are published to the site. Everything else in the repository stays off the site, but is still public on GitHub.

## Sign-in

- `docs/config.js` holds the Google client ID, browser API key, project number and sheet IDs. These are public identifiers. Until the first three are filled in, the button says sign-in isn't ready.
- `docs/app.js` asks only for Google's per-file permission (`drive.file`). The first time, each person picks the farm's sheets in Google's picker, which lists only the sheets shared with them.
- Access follows each sheet's sharing settings. Whoever can open the finance sheet sees the owner pages; whoever can open only the family sheet sees the family pages.
- `?demo=owner` and `?demo=family` show the pages with invented data (`docs/sample.js`) and no sign-in.

To run it locally: `python3 -m http.server 8000 --directory docs`.

This repository is public. Keep names, financial details and other private information out of the code, commits, issues and pull requests.

## Trial server (`server/`)

A version of the site that runs as a Cloudflare Worker, so nobody has to pick files. It is separate from `docs/` and does not affect the live site.

- Cloudflare Access handles signing in, with Google or an emailed code. The Worker checks the signed token Access adds to each request and refuses any data request without a valid one.
- The Worker reads the finance sheet as a Google service account. Its key is the Cloudflare secret `GOOGLE_SERVICE_ACCOUNT` (the whole JSON file) and must never be in this repository.
- The People tab of that sheet decides who sees what: Role is Treasurer, Owner or Family, and "Google account" (or "Email") holds the address the person signs in with. All of this is decided in `server/src/access.js`.
- Every push to `main` deploys: Cloudflare runs `npx wrangler deploy`, which reads `wrangler.jsonc`. That file sits at the top of the repository on purpose: without it, Cloudflare publishes `docs/` instead of the server. Builds for other branches are turned off.
- Every ten minutes the Worker makes the emails in the Access policy named in `ACCESS_POLICY` match the People tab (`server/src/sync.js`). It needs the secret `ACCESS_API_TOKEN`, a Cloudflare token with only the "Access: Policies Edit" permission; without it, nothing is changed.

To test: `cd server && npm install && npm test`.
