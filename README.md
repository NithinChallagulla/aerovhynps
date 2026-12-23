# Aerovhyn

A private workspace for one administrator and five interns.

## Deploy

1. Import this GitHub repository into Netlify and select main. Use the repository root, leave the build command blank and publish public. The function directory and bundler are configured in netlify.toml. Production requires the existing private Drive workspace, authorized Apps Script deployment, and AEROVHYN_DRIVE_SECRET configured as a production-only secret.
2. Open the deployed HTTPS site. Type admin and use the separately supplied password. Keep the credentials file private and give each intern only their own login.
3. Open Team to change display names or reset intern passwords. Create a project and assign a task. Verify in a separate browser profile that the assigned intern sees it and another intern does not. Refresh after changes by others.
4. Interns can post comments and delivery links and move work to In review. Admin marks tasks Done or returns them for changes. Updates are team-wide. Authors and admins can delete them. Project details are visible to admins, the selected lead and interns with tasks in that project. Each intern sees only their own tasks. Reassignment transfers the task's discussion to the new owner.

## Storage and access

The authoritative encrypted workspace.json.enc snapshot is in the private Aerovhyn ERP Private 50dbb96a folder on Google Drive. Separate encrypted assignment files are created for each intern when their assignments change. Drive also contains encrypted media. GitHub holds application code and initial account hashes. Keep the admin password safe. Each login replaces that account's previous session and expires after eight hours. Use separate browser profiles for simultaneous accounts.

Use a single trusted production site. Avoid untrusted deploy previews with access to site storage. Treat the JSON as confidential. Back up the index and referenced files privately before destructive changes. Deletions are permanent. The activity feed keeps 300 entries. The server reads the assignment files and replaces changed files using a conditional index update and is intended for a small team. Conflicting writes are rejected. Copy any unsaved text before refreshing.

## Password security

Every pre-upgrade intern must set a private password before accessing work. Enter the current password twice during onboarding (once at login and once to authorize the change). The setup session expires after 15 minutes. Admin-issued temporary passwords follow the same flow. Verify identity privately before resetting an account. A phone number alone cannot verify identity. Complete onboarding promptly and disable unused accounts.

Intern passwords can be 6–256 characters, including six digits. Use a longer unique password where possible. Admin passwords require at least 15 characters and five distinct characters. Use Password to change credentials later. The current and previous four passwords are rejected. Five failed attempts within a 15-minute window block authentication until the window ends. Password changes rotate the session. The first persisted authentication migrates legacy records and invalidates old sessions. Avoid rolling back to older deployments or restoring outdated credential records. Keep the repository private, restrict deployment access and disable untrusted previews.

## Development

Use Node 22 and npm ci. Run Netlify Dev with a separate development store. A plain static server cannot run the API. Run npm test -- /path/to/Private-logins.txt with the original six seed credentials (username and password separated by whitespace per line). Tests use an in-memory store and do not touch live data. Never commit passwords.

## Mobile and media

Open the production HTTPS URL in Android Chrome, select Install app and launch from the home screen. Sign in and choose Enable alerts. Allow notifications in Android and Chrome. Up to ten devices can receive alerts per account. Use Test alert to check server delivery. Turning off alerts affects this device. Signing out revokes all sessions and removes all subscriptions. Devices that previously enabled alerts reconnect when that account signs in again. Assignments, status changes, comments, project changes, posts and removals notify affected recipients except the actor. Chat and task comment notifications include the sender and up to 160 characters of text. These previews may appear on lock screens. Delivery requires a working push service and browser permission. No private workspace data is cached for offline use.

Choose Updates → New update → Share with. Everyone publishes to the team. A specific recipient restricts the post and attachment to the two accounts. Administrators can see generic activity metadata. The server encrypts each attachment using AES-256-GCM with a unique key in the private workspace index. Back up the index and media together. The attachment limit is 2 GB (2,147,483,648 bytes) per file. Large files use independently encrypted 3 MiB parts on Drive. Keep the page open while uploading. Failed or abandoned uploads and interrupted deletion can leave encrypted parts in Drive. Treat downloads as untrusted.

### Drive media storage

Images and videos display in the app. Tap a preview to open the full-screen viewer. PDFs and audio remain downloadable. New uploads use the Google Apps Script web app Aerovhyn ERP Media with the fixed DB folder. Drive contains only encrypted .enc files. Keep the workspace index private and backed up because it contains the per-file keys. The server encrypts workspace JSON using AES-256-GCM and signs operations with a separately derived key. Keep the private folder restricted. Preserve the production secret because replacing or losing it makes the encrypted workspace unreadable.

The Apps Script checks HMAC signatures, timestamps and nonces. A script lock and a revision check protect against conflicting writes. Changes create versioned assignment snapshots, so historical copies can remain in Drive. Do not rename or duplicate the database folder. The media folder contains encrypted files only. Deleting an attachment moves its encrypted file to Drive Trash when cleanup succeeds.

## Session logs

Admins can open Activity to see the latest 300 sessions across the workspace.
The Netlify function uses the site’s Netlify Blobs store named erp-sessions.
Keep access to the site and its storage restricted to trusted operators.
Logs contain account IDs and timestamps. Session cookies are never stored in the log.

Visible tabs check in every minute. Online time estimates visibility per session,
including idle time, and excludes gaps longer than 90 seconds. A hidden tab
sends a best-effort pause. Closing the browser does not imply explicit logout.
A missing login time means tracking began after sign-in. Sign-out revokes other
sessions for that account. Logging failures do not block authentication and
can leave gaps in the report. Check function warnings if entries are missing.

## Google Calendar

Choose Connect Google Calendar in the ERP header and confirm in Google.
Manage Google Calendar lets you reopen setup or revoke the link. If your phone
skips the prompt, connect on a computer using the same Google account.
The feed includes open task titles and due dates, plus assignees for admins who
see the whole team. Google controls refresh timing. The link works without a
login and stays valid after logout. Revoke it in the ERP to stop new reads,
then unsubscribe in Google Calendar to remove the cached calendar.
