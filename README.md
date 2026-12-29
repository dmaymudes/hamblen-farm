# Hamblen Farm

A private family site at hamblenfarm.net: a public front page, and pages under `/farm/` that open after signing in. It runs as a Cloudflare Worker from `server/`. The private information lives in Google Sheets, never here.

This repository is public. Keep names, financial details and other private information out of the code, commits, issues and pull requests.

## How it works

- Cloudflare Access handles signing in, with Google or an emailed code. The Worker checks the signed token Access adds to each request and refuses any data request without a valid one.
- The Worker reads the finance sheet as a Google service account. Its key is the Cloudflare secret `GOOGLE_SERVICE_ACCOUNT` (the whole JSON file) and must never be in this repository.
- The People tab of that sheet decides who sees what: Role is Treasurer, Owner or Family, and "Google account" (or "Email") holds the address the person signs in with. All of this is decided in `server/src/access.js`.
- Owners see dues, the bank balance, spending by category for every year on record, and the barns as a separate project. The Budget tab goes to the treasurer only until its "Show to all owners?" column says Yes. Columns are found by their headers, so renaming a header in the sheet breaks the page.
- Owners can add a bill (`server/src/bills.js`), which becomes a new row on the Transactions tab. The service account needs Editor access to the sheet for that. Bills from anyone but the treasurer get the status "Check".
- Everyone who is signed in can read and add to-dos and notes, and check to-dos off (`server/src/lists.js`). They live in a sheet of their own (`NOTES_SHEET_ID` in `wrangler.jsonc`), shared with the service account as Editor, so family never touches the finance sheet. Owners can remove anything, and others only what they wrote. Removing only fills in "Removed by", so clearing that cell brings the row back.
- Everyone who is signed in sees the photos in a private Drive folder (`PHOTOS_FOLDER_ID` in `wrangler.jsonc`), read by `server/src/photos.js`. The folder is shared with the service account, and the Google Cloud project needs the Drive API turned on. Add a photo by putting it in the folder; its description, or else its name, becomes the caption. Never commit family photos: this repository is public.
- Every push to `main` deploys: Cloudflare runs `npx wrangler deploy`, which reads `wrangler.jsonc`. That file sits at the top of the repository on purpose: without it, Cloudflare can't find the server. Builds for other branches are turned off.
- Every ten minutes the Worker makes the emails in the Access policy named in `ACCESS_POLICY` match the People tab (`server/src/sync.js`). It needs the secret `ACCESS_API_TOKEN`, a Cloudflare token with only the "Access: Policies Edit" permission; without it, nothing is changed.

To test: `cd server && npm install && npm test`.
