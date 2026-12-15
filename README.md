# Aerovhynps

A private workspace for one administrator and four interns.

## Deploy

1. Import this GitHub repository into Netlify and select main. Use the repository root, leave the build command blank and publish public. The function directory and bundler are configured in netlify.toml. No external database or environment variables are required.
2. Open the deployed HTTPS site. Select admin and use the separately supplied password. Keep the credentials file private and give each intern only their own login.
3. Open Team to change display names or reset intern passwords. Create a project and assign a task. Verify in a separate browser profile that the assigned intern sees it and another intern does not. Refresh after changes by others.
4. Interns can post comments and delivery links and move work to In review. Admin marks tasks Done or returns them for changes. Updates and project descriptions are team-wide. Reassignment transfers the task's discussion to the new owner.

## Storage and access

The Netlify Function stores workspace.json in the site’s workspace Blobs store. Git holds initial account hashes only. After initialization editing the seed does not change accounts. Keep the admin password safe. Each login replaces that account's previous session and expires after 12 hours. Use separate browser profiles for simultaneous accounts.

Use a single trusted production site. Avoid untrusted deploy previews with access to site storage. Treat the JSON as confidential. Back it up privately before destructive changes. Deletions are permanent. The activity feed keeps 300 entries. This design reads and writes the entire document and is intended for a small team. Conflicting writes are rejected. Copy any unsaved text before refreshing.

## Development

Use Node 22 and npm ci. Run Netlify Dev with a separate development store. A plain static server cannot run the API. Run npm test -- /path/to/Private-logins.txt with the original five seed credentials (username and password separated by whitespace per line). Tests use an in-memory store and do not touch live data. Never commit passwords.
