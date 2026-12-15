# Aerovhyn

A private workspace for one administrator and five interns.

## Deploy

1. Import this GitHub repository into Netlify and select main. Use the repository root, leave the build command blank and publish public. The function directory and bundler are configured in netlify.toml. No external database or environment variables are required.
2. Open the deployed HTTPS site. Type admin and use the separately supplied password. Keep the credentials file private and give each intern only their own login.
3. Open Team to change display names or reset intern passwords. Create a project and assign a task. Verify in a separate browser profile that the assigned intern sees it and another intern does not. Refresh after changes by others.
4. Interns can post comments and delivery links and move work to In review. Admin marks tasks Done or returns them for changes. Updates are team-wide. Authors and admins can delete them. Project details are visible to admins, the selected lead and interns with tasks in that project. Each intern sees only their own tasks. Reassignment transfers the task's discussion to the new owner.

## Storage and access

The Netlify Function stores a shared index and project catalog in workspace.json alongside versioned assignments/<username>/<version>.json files for each intern in the site’s workspace Blobs store. Git holds initial account hashes only. Existing accounts retain their settings. The new Vijay account is added automatically on upgrade. Keep the admin password safe. Each login replaces that account's previous session and expires after eight hours. Use separate browser profiles for simultaneous accounts.

Use a single trusted production site. Avoid untrusted deploy previews with access to site storage. Treat the JSON as confidential. Back up the index and referenced files privately before destructive changes. Deletions are permanent. The activity feed keeps 300 entries. The server reads the assignment files and replaces changed files using a conditional index update and is intended for a small team. Conflicting writes are rejected. Copy any unsaved text before refreshing.

## Password security

Every pre-upgrade intern must set a private password before accessing work. Enter the current password twice during onboarding (once at login and once to authorize the change). The setup session expires after 15 minutes. Admin-issued temporary passwords follow the same flow. Verify identity privately before resetting an account. A phone number alone cannot verify identity. Complete onboarding promptly and disable unused accounts.

Use Password to change credentials later. The current and previous four passwords are rejected. Five failed attempts within a 15-minute window block authentication until the window ends. Password changes rotate the session. The first persisted authentication migrates legacy records and invalidates old sessions. Avoid rolling back to older deployments or restoring outdated credential records. Keep the repository private, restrict deployment access and disable untrusted previews.

## Development

Use Node 22 and npm ci. Run Netlify Dev with a separate development store. A plain static server cannot run the API. Run npm test -- /path/to/Private-logins.txt with the original six seed credentials (username and password separated by whitespace per line). Tests use an in-memory store and do not touch live data. Never commit passwords.
