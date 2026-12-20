# Codenith Cloud

Deploy this folder as a private ChatGPT Site with a Worker entry point and a D1 binding named DB. Use the Site's own .openai/hosting.json with project_id and "d1": "DB", run npm run build and npm run validate, then publish dist with the drizzle migrations. The project ID and credentials are deployment-specific. Never expose the Worker on an origin where callers can supply their own oai-authenticated-user-id header. The trusted gateway handles sign-in and sign-out. The default deployment is owner-only. Public release downloads do not include access to anyone else's hosted workspaces.

Use Node 24 and run node --test scripts/tests.mjs in this folder to test the worker. npm run dev runs a loopback-only demo with an in-memory identity and database. Never publish that server.

## 1.0.0 Preview 5 · Companion and live apps

Apply migrations through **0032** before updating either Worker. The companion uses the same trusted identity gateway, database and workspace ownership checks as the main dashboard. Sign in and open **Mobile & live apps** or visit `/companion/` on your device. Keep both Workers on the same release. The automation schedule purges expired previews and subscriptions. Access checks also enforce expiration on every read.

**Agents** lists the latest 20 jobs in the selected workspace. Scan, tidy or choose an enabled model. Model jobs send saved Cloud files and the reviewed prompt to the selected provider using your personal allowance. Dictation needs local browser support and an installed language pack. Cancelling a running job discards the result. Provider charges may already apply. Inspect saved and proposed text before applying to the same Cloud revision or rejecting. For paired desktop proposals, use **Thread sync** in the full dashboard. The desktop still requires local approval.

**Live apps** publishes one self-contained saved HTML file per link, including its inline styles and scripts. Use the dashboard file editor to save the file first. Review the source, access level and lifetime. The default is owner-only for 15 minutes. Link mode allows signed-in people with the URL who can access this deployment. Sign in before opening a link. The token is returned once in the URL fragment and only its digest is stored in the database. The published copy stays fixed until you choose **Publish update**. Revoke and recreate to change access. Each account can hold ten active links for up to one day.

The viewer runs app code in a sandboxed iframe with an opaque origin. Use trusted content only. External dependencies, API calls and forms are unsupported. The viewer checks for changes every ten seconds while connected. Expiry and revocation prevent future reads. They cannot erase copies already retrieved by viewers. Never include credentials, private source or customer data.

**Alerts** shows recent job activity without extra configuration. For optional browser push, serve over HTTPS and configure these Worker bindings on the dashboard and automation deployments using the same VAPID key pair.

- `VAPID_PUBLIC_KEY` holds the uncompressed P-256 public point in unpadded base64url form.
- `VAPID_PRIVATE_JWK` holds the matching private signing key as a JSON string. Set this as a secret.
- `VAPID_SUBJECT` holds a monitored mailto address or HTTPS contact URL.

Choose **Enable or renew** to register a browser for 30 days. Up to five subscriptions per account are supported. The service worker is scoped to `/companion/`. Supported push destinations use the FCM, Mozilla or Apple push services. Signed empty notifications carry no project content. Push delivery is best effort. Select **Turn off** before leaving a shared device. Revoked or expired subscriptions do not receive further sends. Deleting the account removes its links and subscriptions. The local demonstration uses simulated delivery and never needs real provider credentials.

## Operations and support

Before enabling 0.9.0, back up the database, apply migrations through 0031 and upgrade the dashboard and automation workers together. Test recovery in an isolated deployment. Both workers must share the same database. Enable the automation timer for outbound checks and reply recovery.

### Support

Open **Account → Run diagnostics**. Download the support report to inspect build and time, interrupted job counts, retry counts by provider, missing billing periods and current usage differences on plans you own. It excludes names, account IDs, file contents and credentials. No report is sent automatically. Review it before sharing. [File a reproducible issue](https://github.com/0xaditya-sys/pascal.codes/issues/new) with the OS, version and steps. Keep private code, raw logs, billing reports and backups out of public issues. Use your deployment operator's private escalation process for sensitive incidents.

### Backup and recovery

- **Account → Download saved workspaces** exports personal workspace files. Restore a selected workspace under a distinct name. Version 2 includes a checksum. Legacy backups show a warning.
- **Team controls → Download team backup** exports a consistent snapshot of team project files, memory and unfinished task titles. **Account → Team recovery** checks the archive and restores it in one transaction as a separate owner-only team with unassigned drafts. Invitations, new project sharing, MCP and funded model routes start disabled. Review files and set policy before granting access. Owners have a ten-team limit.
- The team archive excludes secrets, users, settings, history, comments, proposals, approvals, subscriptions and billing records. These downloads contain private data. Use only trusted files. A checksum detects accidental changes and cannot prove who made a backup. Keep separate protected database backups and keys for full disaster recovery. Test a restore with delivery workers offline. Compare project counts and file contents before reconnecting.

### Incident response

1. Open **Account → Review incident status → Start incident hold**. Confirm the scope. The hold cancels queued and running jobs for this account and jobs funded by teams you own, pauses those teams' running tasks and blocks new jobs, managed team runs, remote tool calls, account replies and provider probes. Existing workspace pauses remain in place. Other accounts and personal work in those accounts stay independent. Already dispatched calls may complete or incur costs. The hold does not revoke sign-in or disable editing.
2. Record the time and build, preserve restricted evidence, remove compromised members, revoke compromised grants at their providers and rotate secrets. For a deployment-wide incident, stop both workers. Check the private support report and retained team audit. Reconcile deletions and credential revocations before enabling a restored database.
3. Review pending destinations and remove unwanted subscriptions before resolving. Resolve the hold from Account after checking scope. Cancelled jobs stay cancelled, paused team tasks need manual resumption, missed schedules are skipped and pending replies become eligible again. Inspect provider threads before using **Retry reply** on exhausted deliveries. Lost acknowledgments can cause repeated external messages. Redelivering a signed issue event with the same subscription and event ID reuses the retained seven-day receipt.
4. Run health checks and review usage. Record follow-up actions. Account shows the most recent 20 incident transitions. Owned teams also receive audit events subject to their retention policy.

### Billing reconciliation

**Account → Download reconciliation** lists each owned plan's local billing periods, invoice reference, recorded debits, retained dispatches, anonymous counts preserved after account deletion, and discrepancies. A positive difference means the invoice counter exceeds the available ledger. Missing periods, mismatches and unconfirmed receipts need review. HTTP successes, failures, extra route attempts and attempts on retained cancelled jobs can overlap. A successful HTTP response does not imply an accepted edit. Deleted dispatch records from before 0031 cannot be reconstructed.

Compare flagged periods with the invoice history and provider logs before taking action. The check leaves invoices and budgets untouched. It measures local allowance debits. Stripe remains in test mode and no live payments or bank settlements are reconciled.

### Integration health

**Account → Check connections** queues read-only checks for your GitHub repository, Slack workspace, Linear organization, Jira user and Teams channel. The automation timer processes up to five per tick. Refresh results after the next tick. Rechecks are limited to once a minute per subscription. A queued result that persists can indicate a missing timer or incident hold. A denied check may need additional read permissions. Check the configured identity and destination before rotating a credential. Retry rate-limited checks later. Only status and time are stored. Passing a read check does not guarantee reply permissions. Use a private test conversation for end-to-end validation.

Release tests simulate providers and exercise two teams with separate permissions and budgets, independent review, a failed reply and replay of the same signed issue. Publishing a PR link requires confirmation. Codenith does not create a hosted tenant or send test messages on installation.

## Team controls in Preview 8

Apply migrations through 0031 and upgrade both workers. In **Teams → Team controls**, the owner can inherit the deployment model catalog or select allowed provider/model IDs for jobs using this team's allowance. An empty selection blocks all team-funded model calls. The server checks the route before submission and again at each dispatch. A policy change cancels queued and running team jobs that have a disallowed model among their approved routes. Refresh the dashboard to see the latest options. Personal funding and personal keys are outside this policy.

Removing an editor cancels their pending and running jobs on that team's allowance. A request already sent to a provider can still finish and count toward usage. Its late response cannot publish a proposal to the cancelled job.

**Privacy and retention** lets owners prevent new project copies, disable outbound MCP calls and turn off invitations. Disabling invitations also removes pending codes. Existing shared copies remain. Remote work already sent can still complete. Set audit retention to 1–365 days (default 30). Shortening retention deletes older events immediately. This period applies only to the audit log. Account content, directory entries, billing history and downloaded exports have independent lifetimes.

**Export audit log** downloads NDJSON for the configured window. Events include membership IDs, model routes, privacy settings, directory changes and credential aliases. Prompts, files, token values and directory names are excluded. The automation timer and exports prune expired events. Team deletion removes its log. **Download admin report** returns JSON with policy, member, invitation, project and task counts, reservations per model in the retained window and the last recorded billing period. It omits member names and project content.

### Managed sign-in and provisioning

Use a separate private dashboard and D1 database for a managed deployment. Protect the entire dashboard origin with Cloudflare Access and a human identity provider. Keep the automation worker on a separate HTTPS origin sharing the same DB. Never route dashboard traffic through that public worker. These identities do not map to existing ChatGPT Site accounts.

1. On **both** workers set `ACCESS_ISSUER` to the exact team origin such as `https://example.cloudflareaccess.com` with no trailing slash, `ACCESS_AUD` to the dashboard application's audience and `ACCESS_OWNER_SUB` to the bootstrap administrator's verified Access subject. Keep deployment settings outside source control. Partial configuration blocks sign-in. Leaving all three unset selects the original trusted Sites gateway.
2. The dashboard checks the Access assertion's RS256 signature against the configured issuer's keys, issuer, audience, token type, expiry and optional not-before time. It requires a user email and uses issuer plus subject for identity. Only the bootstrap owner can create teams. Invitations are disabled in this mode.
3. As owner, create a team and use **Team controls → Create SCIM token**. Store the one-time bearer credential in the provisioning service. Use the automation origin plus the displayed `/scim/v2/<team UUID>` path as its base URL. Only a digest is stored. Rotation or revocation prevents further provisioning with that token. It leaves existing memberships intact.
4. Send SCIM JSON to `/Users`. Map immutable `externalId` to the exact Access `sub`, supply unique `userName` and `displayName` values, and set optional `userType` to `viewer` (default) or `editor` at creation. Editors may spend team allowance. Use boolean `active`. Labels are visible to teammates and default to userName. Set a non-sensitive display name. Roles are fixed until deletion and recreation. A team permits 30 members and invitations combined, and 100 directory entries including inactive accounts.
5. Test with a non-owner account. Start a team-funded job, send the replacement below to `PATCH /Users/<id>`, then verify cancellation, denied requests and a retained removal event. The final active membership removal invalidates old tabs, GitHub sessions, headless tokens and subscriptions. Other team memberships still grant access to their own teams. Deprovisioning preserves personal files. Delete inactive directory entries with `DELETE /Users/<id>`.

```json
{"schemas":["urn:ietf:params:scim:api:messages:2.0:PatchOp"],"Operations":[{"op":"replace","path":"active","value":false}]}
```

This preview supports ServiceProviderConfig, Users create, list, read, PUT, DELETE and PATCH replace of active, userName or displayName. Use startIndex and count or equality filters on userName and externalId. Groups, bulk, password sync and arbitrary filters are unsupported. Tests use locally signed assertions and simulated provider responses. Validate your provider's attribute mappings in staging.

### Managed MCP credentials

Set a dedicated `TEAM_SECRET_KEY` on the private dashboard worker using a secret binding containing 32 random bytes encoded as standard base64. For each approved HTTPS endpoint in `TEAM_MCP`, set `managed` to true and omit the static token. Save the bearer credential in Team controls. Owners can replace or remove it without reading it back. AES-GCM binds the saved value to the team, alias and exact endpoint URL. A missing credential blocks that endpoint. After an endpoint or encryption key change, re-enter the credential. Removing the local copy does not invalidate a token at its provider. Revoke compromised tokens there too. Keep the encryption key separate from database backups.

## Plans and invoices in Preview 7

Apply migrations through 0028, then upgrade both workers. Billing is a sandbox. It does not collect live subscription payments. A hosted model call can still incur real provider charges. Use fixture keys and mock responses for local tests.

1. Open **Plans and invoices** for a personal plan or **Teams → Team billing** for the selected team. Only the owner can subscribe, manage renewal, change limits, acknowledge alerts or download invoices. Editors can view their own allowance and total usage. Viewers have no billing access.
2. Start a sandbox subscription. Set a monthly budget in hosted model requests up to the included allowance. Teams can also set a common monthly cap per member. Zero blocks new requests. Set a warning percentage between 1 and 100.
3. In a saved workspace choose a model and **Request allowance**. Choose the team explicitly to use its pool. The job and its files stay private. A retry uses its original funding source. An exhausted or inaccessible team does not switch to personal funding. Existing daily limits also apply.
4. Review **Usage and limits** for today's breakdown. Each hosted attempt, including fallbacks and retries, consumes one request. An in-flight cancellation discards the job result but keeps the reservation. A failed or unpriced attempt still counts. Team totals survive removal of the member or workspace.
5. The billing screen shows current-period usage and warnings. The owner's sidebar shows unread alerts after a workspace refresh or a job update. Warning and exhaustion messages are recorded at most once each per period. Mark them read from the plan. The current balance remains visible after acknowledgement.

### Local simulator

The default `BILLING_MODE=sandbox` uses calendar months in UTC. Sample personal and team plans include 100 and 500 requests respectively, with illustrative flat fees of USD 10 and USD 40. Set `PERSONAL_MONTHLY_REQUESTS` and `TEAM_MONTHLY_REQUESTS` to positive integer allowances before creating a plan. A sandbox invoice is generated on first use of a period. Download the text invoice for its dates, included requests, usage at download, sample fee and zero amount due. The dashboard shows the last 24 issued invoices. Cancellation stops renewal at month end. Resume before it ends to keep renewing. Changing a limit or resuming a plan does not reset usage.

An unconfigured personal account retains the deployment's existing request policy. Set `REQUIRE_SUBSCRIPTION=1` to require a plan for hosted keys on every account. Do not treat this simulator as payment verification.

### Stripe test adapter

Use a separate test deployment and database. Set `BILLING_MODE=stripe-test`, save `STRIPE_TEST_SECRET` as a private worker secret, and configure `STRIPE_PERSONAL_PRICE` and `STRIPE_TEAM_PRICE` with recurring monthly Stripe test price IDs. Enable the [test customer portal](https://docs.stripe.com/customer-management) with cancellation controls. Keep quantity at one and disable switching to unsupported prices. Live keys are rejected. Never put keys in the public worker configuration, shared project, source or browser.

Use **Open test checkout** and follow the Stripe link. After returning, refresh the original personal or team billing screen. The private worker queries Stripe on demand and before admitting a hosted job. It checks the customer, price, quantity, period and subscription status. The return link cannot activate a plan. A provider error blocks admission. For Stripe plans use **Manage in Stripe** to manage renewal, then refresh. Test invoices open on the provider's hosted page or download through a supplied PDF link. Deleting local data does not delete external test customer records. Release automation exercises simulated Stripe responses. Operators should test their own price, portal and invoice settings in a Stripe sandbox.

### Personal model keys

Operators may provision a private worker secret `PERSONAL_PROVIDER_KEYS` containing a JSON object keyed by the gateway's authenticated user ID. Each value maps provider names such as `gemini` or `openai` to that user's own key. Only use this option with the user's consent. Choose **Personal key** for an already configured provider route. Automatic fallback requires a personal key for every selected provider. Personal-key calls count toward daily safety limits and appear separately in usage. They never use a monthly plan or a team pool. Provider pricing still applies. Remove the external secret separately when deprovisioning the account.

## Usage and limits in Preview 7

Apply migrations through 0028 before deploying both workers. Open a saved workspace and choose **Background agent → Usage and limits**. The daily cap applies across the signed-in account's hosted projects. Choose zero to pause model calls or clear the field to remove your personal cap. The lower of the personal and deployment limits applies. The dashboard warns at 80% and when no requests remain. The counter resets at midnight UTC.

Each hosted attempt reserves one slot immediately before dispatch. Automatic fallbacks and explicit retries each need their own slot. If a request fails, times out or returns after cancellation, it still used a slot. Cancellation prevents a late result from changing the job outcome. Offline operations, including the jobs API checks, do not consume these slots.

The project breakdown starts with this upgrade. Existing account totals remain intact. Each row groups today's attempts by saved workspace and provider/model. Attempts waiting for a receipt are pending and also count as unpriced. The cost estimate uses only responses with known usage and configured rates. Removed workspaces are grouped together. Deleting the account clears the ledger and personal limit. Estimated model costs are separate from simulated subscription fees.

## Headless jobs in Preview 6

Apply migrations through 0026 and upgrade both workers. Open a saved workspace and choose **Background agent → Headless API tokens**. Choose audit or cleanup. Grant cancellation and artifact downloads independently if needed, then confirm. Existing tokens keep their original permissions. Download access can reveal source text. Copy the token once and store it in a CI secret named `CODENITH_API_TOKEN`. Assign the HTTPS origin of your automation worker to `CODENITH_API_ORIGIN`. Run the following commands with Node 24 in this folder.

```sh
node scripts/jobs-cli.mjs start audit build-104
node scripts/jobs-cli.mjs status JOB_UUID
node scripts/jobs-cli.mjs follow JOB_UUID
node scripts/jobs-cli.mjs download JOB_UUID result.json
node scripts/jobs-cli.mjs cancel OTHER_JOB_UUID
```

For JavaScript, import `createJobsClient` from `./scripts/jobs-client.mjs`, call it with the origin and token, then await `client.start('audit', 'build-104')` and `client.status(id)`. Use a unique key for each intended run. Retry with the original key after network failure.

- Send an empty POST to `/v1/jobs/audit` or `/v1/jobs/tidy` with an Authorization bearer token and an Idempotency-Key of 1–96 letters, digits, periods, underscores, colons or hyphens. The response contains a job ID. Repeated submissions by that token return the same ID. A changed saved revision produces HTTP 409 instead of scheduling a different run with the same key.
- Send GET to `/v1/jobs/JOB_UUID` with the same bearer token. It returns the job ID, status, operation, revision and creation time while the job remains in history. The dashboard retains reports and cleanup proposals for review.
- Each token lasts 24 hours, permits one operation in one workspace and can read only its own job statuses. Each workspace has up to eight active tokens. The API allows 60 requests per token per UTC minute, plus existing job quotas. HTTP 429 means the token request limit was reached. Pausing triggers prevents new API jobs. Revoking a token stops further requests. Already submitted jobs remain in the dashboard.
- GET `/v1/jobs/JOB_UUID/events` returns server-sent events with increasing IDs and JSON data containing id, seq, status and created (milliseconds since epoch). Set Last-Event-ID to the last processed sequence number when reconnecting. Streams close after a terminal event, loss of access or about ten seconds. A new connection counts toward the request limit. No source text is streamed.
- POST `/v1/jobs/JOB_UUID/cancel` with no body requires cancellation permission. These jobs stay queued for 2.5 seconds before starting so a client can cancel even a quick check. Cancelling twice is safe. A completed or failed job returns HTTP 409. Cancelling a running check discards its output.
- GET `/v1/jobs/JOB_UUID/artifact` requires download permission and a completed job. The JSON attachment contains status metadata, a report and proposed file changes. A download never applies changes. The CLI writes a new file with owner-only permissions on Unix and refuses to overwrite an existing file.
- Call `client.cancel(id)` or `client.artifact(id)` from JavaScript. Use `for await (const event of client.events(id, {after: 0}))` to consume updates. The client resumes short streams for up to 90 seconds. Pass an AbortSignal as `signal` to end the local subscription. This leaves the job running. The CLI prints one JSON line per event and exits unsuccessfully on failure or cancellation.

### CI setup

Copy [jobs-ci.example.yml](scripts/jobs-ci.example.yml) to `.github/workflows/codenith-saved-check.yml` and keep both client scripts at their original paths. Configure the repository variable `CODENITH_API_ORIGIN` and secret `CODENITH_API_TOKEN`. Run the workflow on the default branch with a matching operation. It checks the token's saved Cloud workspace. It sends no checkout contents and logs no reports or file changes. Re-running the same workflow run reuses the submission key. Choose a new run for a new saved revision. Refresh the secret when its 24-hour token expires.

## Shared settings in Preview 5

Apply migrations through 0024 and update both workers. In the private dashboard open **Teams → Team settings**, or **Project settings** beside a shared copy. Select a type and **Add entry**. Expand an entry to edit or remove it. Members can read settings. Only the team owner can change them or restore a version. Refresh after changing teams. Settings apply to shared Cloud tasks. Personal projects, installed desktop plugins and model accounts stay separate.

| Type | Behavior |
| --- | --- |
| Rule | Use Guidance for text, or allow or deny audits, cleanup, manual edits or MCP. All denials win over conflicting allowances across both scopes. Allow cannot bypass membership, assignment or deployment restrictions. |
| Skill | Create a reusable audit or cleanup preset. Its instructions guide the operator. The task runs the chosen offline operation. A comma-separated list of exact server/tool names limits manual MCP access while selected. An empty list permits no tools for the skill. |
| Hook | Check all saved files before a run or edit, or the proposed result before approval. Block on merge markers, TODO / FIXME or trailing spaces. A failure identifies the hook and file. All inherited checks run. |
| Plugin | Paste a skill-only Codenith JSON manifest. Its named skills appear in the task operation menu. Up to twelve per bundle. Missing mode defaults to audit. Shell commands and executable plugin code are unsupported. |
| MCP server | Register the exact alias and a comma-separated list of tools configured for this team. A project may narrow the list. Removing a project override restores inheritance. Remove a team registration to revoke the alias, or deny MCP in a project to block all its tools. |
| Knowledge | Add a reference of up to 4,000 characters. Search the current project's titles and contents in attached tasks, then expand an entry to read it. |

A project replaces same-named team skills, plugins and knowledge by type. Names are case-insensitive within a type, while MCP aliases and tool names must match the deployment exactly. **Effective settings** shows inherited checks, conflicts, skills, knowledge and eligible tools. No shared text is executed as a command. Example plugin for the JSON field

```json
{"name":"Quality","skills":[{"name":"Whitespace","mode":"tidy","instructions":"Review the whitespace diff before approval.","tools":[]}]}
```

Each scope holds up to 40 entries and 32 KiB. Saving uses the revision you opened. If a concurrent edit wins, reopen settings and reconcile it. Saving or restoring settings invalidates runs, paused tasks and pending reviews in that scope. Start again under the updated policy. Open **Version history** to inspect and restore one of ten earlier snapshots as a new version, including prior tool permissions. A removed entry can still appear in history. Keep credentials and private information out of entries.

### Connecting an MCP server

An operator sets the private worker secret `TEAM_MCP` to a JSON map keyed by **Deployment team ID** in team settings. Use a dedicated, narrowly scoped service account for each team. Replace these example values in the deployment secret store only.

```json
{"TEAM_UUID":{"docs":{"url":"https://mcp.example.org/mcp","token":"REPLACE_IN_SECRET_STORE","tools":["lookup"]}}}
```

Register **docs** with tool **lookup** in team settings. For a skill, enter **docs/lookup**. The owner or assigned editor can open **MCP tools** on a task, provide a JSON argument object and confirm each invocation. Only the explicit arguments go to the tool. Calls may have external effects. Cancel before confirming if the arguments are wrong. A timeout or revocation cannot undo an action already sent. Results are transient and display up to 8,000 text characters. Treat responses as untrusted.

This client supports HTTPS Streamable HTTP endpoints returning JSON responses for MCP 2025-06-18 with optional bearer authentication. SSE-only, stdio and interactive OAuth servers require a separate compatible gateway. Limit arguments to 8 KiB and responses to 128 KiB. There is a 15-second deadline and no automatic retry. Removing a tool from the deployment allowlist prevents configuration rollback from regranting it.

## Project memory in Preview 5

Apply migrations through 0024. In **Teams**, the owner can open **Project memory** beside a shared project and save up to 4,000 characters of guidance. Everyone on the team sees the latest version when opening that project or an attached task. Treat it as shared text. Do not include credentials. The notes are for teammates and are never executed or sent to model providers.

Up to ten earlier versions are kept for the owner. Restoring a version creates another revision. If another tab saved first, reopen memory and reconcile your draft. **Delete memory** removes the current note and its history from the project. Already downloaded copies and backups are outside this action. A memory change leaves file revisions, pending work and review decisions alone.

## Team workspaces in Preview 4

After applying migrations through 0022 and upgrading both workers, open **Teams** in the private dashboard. The deployment must admit each participant under their own trusted gateway identity. Owner-only deployments remain single-user until configured for team members. Do not share gateway credentials.

1. Choose **Create team**, enter a name and choose an invitation role. A team may have 30 active or pending members.
2. Enter a member label. Share the code privately with the intended teammate. Whoever redeems the code first obtains that role. Codes expire after 24 hours and only a digest is stored. Revoke unused codes under Members.
3. The teammate selects **Join with code**. The owner opens a saved personal workspace, selects **Teams → Share saved files**, checks for secrets, picks the files and confirms. Each of up to ten shared copies has its own revision. Future personal edits stay private. Every member, including viewers, can read and copy shared files, reviews and comments.
4. Owners and editors can **Add draft** and post comments. Open a task. The owner attaches a project, chooses an editor and a separate review owner, then selects **Save assignment**. Choose a new assignment to hand off a running check. This pauses the check so the next editor can resume. Use **Refresh** to reload the roster and task list.
5. The assignee or team owner can start an offline audit or whitespace cleanup, pause, resume, cancel or redirect it to another file or operation. Redirecting restarts from the current shared revision. An open editor or owner task polls every 1.5 seconds. The separate automation worker also advances up to twelve due tasks by one file each minute when nobody is watching. Viewers cannot post, run, steer or approve.
6. Choose a single file and **Edit one file** to submit a manual proposal. The assigned reviewer can request changes or approve a current proposal. The person who started or redirected the run or submitted the edit cannot approve it. Transfer review if needed. Approval changes only the team copy. A competing approval makes older proposals stale. Start again on the new revision.

Each team has room for 100 tasks and each task can hold 100 comments. Removing a member revokes future access, clears their assignments, pauses their active tasks and returns their reviews to the owner. Existing comments remain. Previously displayed files cannot be recalled. **Stop sharing** removes that copy, tasks and comments. Owner account deletion removes their teams. Other account deletions remove that person's memberships, comments and authored tasks.

## Thread sync

Apply the sync_points migration to the existing private deployment. Use Thread Sync from a trusted desktop project and confirm pairing in the signed-in browser on the same computer. Confirm only sessions you initiated. The bridge is bound to 127.0.0.1, checks Host and the exact private Site origin and accepts only the random session bearer. It relays list, read, save and history operations. Site cookies remain in the browser. No inbound firewall rule or public port is needed. Use the JSON handoff if local network access is unavailable. An active tab is required and background throttling may delay updates.

Each account can have 20 synchronized threads. Each stores the latest 25 revisions, up to 900 KB per revision and 14 non-command turns. Draft and plan limits are 16,000 and 32,000 characters. Full proposed before and after text is synced for eligible files, including new files. Command output, credentials from settings, screenshots, binary files, live partial generations, tool grants and workspace paths are excluded. Text and diffs may contain sensitive information. Download checkpoints and individual proposals privately. Delete cloud history explicitly when needed. Deleting a local thread does not erase remote copies.

The dashboard can create threads, save prompts and plans, download a checkpoint, show changed text, record or withdraw a decision on the current diff and restore old content as a fresh revision. Notifications are in-app while connected. Concurrent saves use an atomic revision check. A stale tab keeps its draft and offers a comparison. A changed proposal or restored web checkpoint clears its approval. Desktop import never runs a prompt, writes a file, inherits an approval to run tools or enables undo of a remote file write. It checks pending edits against both the local editor and disk. Recovering different conversation history opens a separate thread in Ask mode. Switch to Agent and review locally to apply.

## Trigger inbox

Apply migration 0021 before starting this worker. Under Background agent, run an audit or whitespace cleanup. Recent jobs shows its source and result. Pause triggers to stop new deliveries. Jobs in progress, direct runs and explicit retries remain available. The paused state belongs to the workspace, so refresh the jobs list after another session changes it.

### External events and daily schedules

Apply migrations through 0021 to the private dashboard database. The private dashboard manages subscriptions. A separate **automation worker** receives signed events and runs the timer with the browser closed. This setup requires access to the same D1 database from both workers. A deployment that only exposes the private Site binding cannot use this separate worker without a shared binding. Never expose the dashboard entry point or accept client-supplied identity headers.

1. From codenith-cloud, copy wrangler.automation.example.toml to wrangler.automation.toml. Fill in your database name and ID. Keep deployment settings private. Use a database with foreign keys enabled.
2. Deploy with `npx wrangler deploy --config wrangler.automation.toml`. Confirm the entry is **worker/automation.js** and the one-minute cron is enabled. This public entry point accepts signed POSTs under /hooks/ and scoped bearer requests under /v1/jobs/. Use the database binding and configure provider credentials only for the optional integrations below. Protect access to D1 and its backups because they contain webhook signing secrets.
3. In **Background agent → Event subscriptions and schedules**, choose one of the options below. Pick **Find unfinished work** or **Trim trailing whitespace**. Up to eight rules per workspace can act on the latest saved revision. No automatic model requests, shell commands, file writes or PRs. Cleanup produces a proposal. Review before applying.
4. Check **Recent jobs** for results. **Pause triggers** blocks new jobs across the workspace. Resume skips paused schedule times. **Remove** revokes the endpoint. Remove and recreate a subscription to rotate the secret. Also remove the corresponding webhook at its source.

**Daily schedules** use a 24-hour time and an IANA zone such as Asia/Kolkata. A local date runs once even when clocks repeat. A missing local time is skipped. The timer checks up to 80 eligible rules per minute per deployment, oldest first. Missed ticks can catch up for 15 minutes. A stopped timer cannot run new jobs. Jobs interrupted after acceptance use the normal explicit Retry control, with at most two retries on the original revision.

**GitHub** requires a repository name such as owner/project. In the repository's webhook settings, add your HTTPS automation URL and the displayed path, choose application/json, enter the one-time secret and select Issues or Workflow runs as appropriate. Use a separate webhook for each rule. Only newly opened issues or failed, completed workflow runs match. Successful runs and unrelated events return 204. Deduplication uses the signed issue ID or workflow run ID and attempt. This triggers a check of saved workspace files. It does not fetch a checkout, execute issue text or post a reply.

**Custom webhook** send UTF-8 JSON with a unique id (1–80 letters, numbers, periods, underscores, hyphens or colons) and timestamp (Unix milliseconds, within five minutes). Set X-Hub-Signature-256 to sha256= followed by a lowercase hexadecimal HMAC-SHA256 over the exact request bytes. Use the one-time secret as the UTF-8 key. For example, set HOOK_URL and HOOK_SECRET on the sender and run this Node 24 module.

```js
import {createHmac, randomUUID} from 'node:crypto';
const body = JSON.stringify({id: randomUUID(), timestamp: Date.now()});
const signature = createHmac('sha256', process.env.HOOK_SECRET).update(body).digest('hex');
const response = await fetch(process.env.HOOK_URL, {
  method: 'POST', redirect: 'error', body,
  headers: {'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + signature}
});
console.log(response.status);
```

The payload limit is 256 KiB. Expect 202 for acceptance and 200 for a duplicate. Redeliver with the same event ID after a temporary 409 (paused, revision race or capacity) or 503. Refresh the timestamp and signature for a delayed custom retry. Receipts last seven days and count one accepted offline job each. GitHub payloads have no signed request timestamp, so an old signed delivery may be accepted after its receipt expires. Keep signatures private. Removing a workspace or account deletes its rules and receipts.

### Delegation with replies

Use this option when you want a start message, a result status and the option to share one approved pull request link back to the original thread. It runs one of two templates on the saved workspace. **audit** reports unfinished work. **tidy** proposes whitespace cleanup for review. Neither template executes text from the conversation. Reports, file paths, job IDs and proposals stay private.

1. Apply migrations through 0021 and deploy the private dashboard and separate automation worker against the same database. Keep the one-minute cron for retries and approved links. Back up first. Migration 0020 copies existing subscriptions into a table with the expanded set of sources.
2. Open **Background agent → Event subscriptions and schedules**. Under **Delegation with replies**, choose a provider. Enter the GitHub owner/repository allowed for PR links and choose a template. Use **Add subscription**, then **Copy hook path**. Append the path to the worker's HTTPS origin. The last component of the path is the subscription ID.
3. Register the URL with the provider. Set the automation worker secret with `npx wrangler secret put CODENITH_INTEGRATIONS --config wrangler.automation.toml`. Paste a JSON object keyed by those subscription IDs. Include all connections on each update. Use a separate signing secret per webhook or app. Bind credentials to a subscription only after verifying the workspace owner and intended recipient. The dashboard never receives tokens.
4. Send the exact command below as the configured user. Verify the two status messages and the private job in **Recent jobs**. Tests in this repository simulate API responses. Validate a new connection in a test channel or project before using it for real work.

Example configuration with placeholders, one entry per connection. Use lowercase repository names and string IDs.

```json
{
  "GITHUB_HOOK_ID": {"provider":"github","repository":"org/repo","actor":"123","signingSecret":"WEBHOOK_SECRET","token":"ISSUES_WRITE_TOKEN"},
  "SLACK_HOOK_ID": {"provider":"slack","repository":"org/repo","actor":"U123","team":"T123","channel":"C123","bot":"U456","signingSecret":"APP_SIGNING_SECRET","token":"BOT_TOKEN"},
  "LINEAR_HOOK_ID": {"provider":"linear","repository":"org/repo","actor":"USER_UUID","organization":"ORG_UUID","issue":"ISSUE_UUID","signingSecret":"WEBHOOK_SECRET","token":"PERSONAL_API_KEY"},
  "JIRA_HOOK_ID": {"provider":"jira","repository":"org/repo","actor":"ACCOUNT_ID","site":"example.atlassian.net","project":"APP","signingSecret":"WEBHOOK_SECRET","token":"BASE64_EMAIL_COLON_API_TOKEN"},
  "TEAMS_HOOK_ID": {"provider":"teams","repository":"org/repo","actor":"ENTRA_USER_UUID","tenant":"TENANT_UUID","team":"TEAMS_TEAM_ID","channel":"CHANNEL_ID","group":"GRAPH_TEAM_UUID","signingSecret":"BASE64_WEBHOOK_KEY","token":"DELEGATED_GRAPH_ACCESS_TOKEN"}
}
```

| Provider | Configure | Delegate and receive updates |
| --- | --- | --- |
| GitHub Issues | Subscribe to issue comments, send JSON and enable a signing secret. Use a token with [Issues write](https://docs.github.com/en/rest/issues/comments#create-an-issue-comment) on this repository. | Add a new comment containing `/codenith audit` or `/codenith tidy` on an open issue. The configured numeric user ID must also be an owner, member or collaborator. Replies stay on that issue. |
| Slack | Configure [Events API](https://docs.slack.dev/reference/events/app_mention/) with app_mentions:read and chat:write, invite the bot and use the bot user ID. Configure its secret before URL verification. | Mention the bot followed by a space and `audit` or `tidy`. Use the configured internal channel. Slack Connect channels are excluded. Replies use the original thread timestamp. |
| Linear | Configure a [Comment webhook](https://linear.app/developers/webhooks) and an API key with comment access. Bind to the organization and issue UUIDs. | Create a comment containing `/codenith audit` or `/codenith tidy`. Replies use the root comment on that issue. |
| Jira Cloud | Use an [admin webhook](https://developer.atlassian.com/cloud/jira/platform/webhooks/) with a secret for comment_created. Restrict to a Jira Software project. Use a service account with Browse Projects and Add Comments. | Post `/codenith audit` or `/codenith tidy` as a plain, unrestricted issue comment. Replies are issue comments visible to the issue audience. Restricted and internal comments are excluded. |
| Microsoft Teams | Create a [Teams outgoing webhook](https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-outgoing-webhook) and save its base64 key. Use a delegated [Graph ChannelMessage.Send token](https://learn.microsoft.com/en-us/graph/api/chatmessage-post-replies?view=graph-rest-1.0). Supply the inbound team and channel IDs plus the Graph team UUID. | In the configured team channel, mention the webhook followed by `audit` or `tidy`. The webhook acknowledges the request. Graph posts updates to the source thread. Rotate expiring delegated tokens on the worker. |

**Approval and delivery.** After the job completes, select **Share PR link** in Recent jobs. Verify the visible destination and the full link. Confirm only if everyone in the thread may see the repository and PR number. The owner approves sharing an existing link. Codenith checks the repository and URL format. It does not create or merge a PR, verify GitHub review status or grant access.

Incoming events require a valid provider signature and a recent timestamp. The worker records one job per delivery and leases outgoing messages to one sender. Check the destination before retrying after a timeout, since a remote service may have accepted a message before the response was lost. After three failed sends, fix the credentials and choose **Retry reply**. Changing a destination or actor blocks old messages. Removing the rule drops pending messages and revokes inbound requests. Also disable the webhook at the provider and remove its secret entry. An in-flight post cannot be recalled.

### GitHub issue delegation

Preview 3 adds an inbound command for open GitHub issues. Upgrade both workers together after applying migration 0020. Existing issue-opened rules keep their behavior. When setting up a new rule, choose **GitHub issue command**, enter the repository and the one authorized person's numeric GitHub user ID, then choose the task. Confirm the ID with that person before granting access. For a given repository and task, choose either an issue-opened rule or a command rule in the workspace. Remove the old rule first to change modes or delegates.

Create a GitHub webhook as above and select **Issue comments**. The allowed user must have GitHub's OWNER, MEMBER or COLLABORATOR association on the comment. They can submit a new comment containing exactly `/codenith audit` or `/codenith tidy` according to the selected task. Only a signed event received within 15 minutes can start a job. Edits, closed issues, pull request comments, extra instructions and bot authors cannot trigger delegation. Replays share the original receipt.

The job runs on saved workspace files. Review the result in Recent jobs. The link to the original comment is built from the configured repository and numeric issue and comment IDs. The account archive includes that link and the delegate ID. No issue body, comment text, workspace content or job result is posted to GitHub. Choose **GitHub Issues** under **Delegation with replies** instead if you want shared updates.

### Signed-in manual API

A trusted signed-in client may POST JSON to /api using the current workspace ID and revision. This example simulates an event. It does not register a public webhook.

```json
{"action":"trigger","space":"WORKSPACE_ID","rev":1,"kind":"audit","source":"webhook","event":"delivery-42"}
```

Use the same event ID when retrying a delivery. Use a different ID for each new task. Each owner, workspace and source has its own ID namespace. IDs must be 1–128 letters, digits, periods, hyphens, underscores or colons. Never include a secret. A new delivery returns HTTP 202. A duplicate for the same revision and task kind returns HTTP 200 and the original job ID, even if the result has aged out of the 50-job history. A stale revision or conflicting kind returns HTTP 409. Receipts expire after seven days and are cleaned up on the next eligible delivery. Deleting a workspace also deletes its receipts.

Manual triggers can run audit and tidy or request a model review after confirmation. The schedule, issue, webhook and ci sources support only audit and tidy. These labels are supplied by the authenticated client. They do not establish who sent an external event. Only the automation worker verifies external signatures and runs the timer.

## Desktop threads

Preview 5 development adds explicit import and download of codenith.thread.v1 conversations. The importer accepts six turns and a follow-up draft up to 16,000 characters, subject to the API request limit of 70,000 bytes. Keep at most 30 threads per account. Saves and deletions require the current revision. Downloads include text and unsaved edits to the draft. A downloaded thread carries no permission to run tools or apply edits.

## Tasks and environments

The dashboard saves up to 100 task drafts per user. Select a workspace to associate a task with its files. Archiving keeps the task available for restore or deletion. Deleting a workspace also deletes its associated drafts. Prepare review opens the AI review form when configured. Run requires confirmation. Code reviews links to projects with model reports or proposed edits.

Environments stores up to 30 shortcuts per user with a repository, optional branch and optional Codespace name. Copy the machine name from GitHub to resume that specific machine. Without a name, the link opens GitHub’s creation screen. Review GitHub's compute, retention and storage terms there. Terminal setup provides copyable install and full-history commands. These commands run in the external GitHub terminal. Manage secrets on GitHub. Forget removes the shortcut only. An environment does not synchronize files with the small hosted editor.

## Workspace jobs

Ten workspaces per account, 24 text files and 48 KiB of serialized files per project. Save before running. The worker scans unfinished work, trims whitespace or proposes literal replacements. It keeps the 50 latest jobs per project and shows the last 20. You can leave the page after submission. Reopen the workspace to review. Cancellation discards late results and cannot recall a model request. Interrupted short tasks expire after 45 seconds. Select Retry in the job history to repeat a failed task on its original saved revision. The server reuses the original task, checks ownership and allows one successor per failed attempt, with three attempts total. Model retries require a fresh confirmation. No shell, VM, package installation or arbitrary code execution is provided in the browser.

AI review sends the prompt and all saved files to the confirmed providers. Use a dedicated provider quota. Keep credentials and sensitive material out of files. The default installation has built-in jobs only. Model output is untrusted and always requires human review. Deleting the project deletes its stored job history.

## GitHub-hosted model

Maintainers can open Actions → Codenith Cloud Agent → Run workflow on main. Enter a public source path (up to 24 KiB) and a public question. The runner loads Qwen2.5-Coder 1.5B via Ollama and gives Codenith a disposable copy of that file in read-only Ask mode. Download Codenith-review from the run for the answer. GitHub runs separately from hosted workspaces. Inputs, logs and results may be public. Never enter secrets. No provider key is required. The workflow cannot commit changes.

## GitHub and accounts

The desktop command **Manage GitHub Account** opens your hosted Account screen. Workspace identity still comes from the trusted ChatGPT gateway. Change your display name, download the saved files as JSON, or disconnect GitHub for this browser, a listed session or all sessions. Signing out disconnects GitHub in this browser. Disconnecting ends the Codenith link. To revoke the upstream grant use GitHub or your connected apps settings. Previously saved copies remain until you remove the file and save or delete the workspace.

Choose **Connect GitHub** and authorize the connection. In a workspace choose **GitHub**, browse accessible repositories or enter owner/repository, supply a source path and select a branch or enter a tag or commit. The first 30 branches are suggested. GitHub access is read-only. An imported file becomes a draft. Choose Save to persist it under your own account. Private copies can then be included in model tasks, so check the files before approving those. Full clones, write-back and terminal execution are outside this preview. Uncheck the account option to import a public file without a token.

### Managed connection

Declare the eligible GitHub plugin and connector in the private Site's hosting manifest with read_only access. The Worker calls the request-scoped CONNECTORS binding for get_user_login, list_repositories, search_branches and fetch_file. The connector ID must match githubConnector in the Worker. Access depends on the signed-in visitor's own connection, consent and repository grants. App credentials never go into the desktop package or public repo. The local dev server uses synthetic preview/example data and example.js. Never deploy that server.

### Optional GitHub App OAuth

For a deployment with its own GitHub App, configure read-only Contents and Metadata access, expiring user tokens and selected repositories. Register the exact HTTPS origin followed by /github/callback. Use server environment bindings GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, GITHUB_CALLBACK_URL and GITHUB_TOKEN_KEY (32 random bytes encoded as base64). Keep server secrets out of the repository and out of the client. When all four are present the Worker uses the GitHub App authorization code flow with S256 PKCE instead of the managed connection. This authorizes repository reads after site sign-in. No password is collected.

Pending requests have a ten-minute lifetime and single-use state. Sessions expire after eight hours or the provider token lifetime, whichever is shorter. Direct access tokens are encrypted with AES-GCM and bound to the owner and session. No refresh tokens are retained. Reconnect after expiry. Rotate the token key only with a plan to invalidate existing links. Keep callback URLs and cookies out of logs. [GitHub App user authorization](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app).

## Autonomous cloud agent

Open Codenith Autonomous Agent in GitHub Actions and run on main. Only users with write access can dispatch. Use public task descriptions without credentials. Runners may consume billable minutes. The default runner is Ubuntu 24.04. An administrator can instead register a dedicated disposable Linux runner labelled codenith-isolated with GitHub CLI, Docker, network access for downloads and enough memory for a 7B model. Never attach a shared machine with sensitive data to a public repository.

The task can change one or more of these existing files, separated by commas.

- codenith-web/index.html
- codenith-cloud/worker/index.js
- codenith-cloud/README.md
- README.md

The model works on excerpts of those files. It can propose up to six exact replacements per round. Tests cover Worker syntax, database behavior, desktop and 375px Chromium layouts, job completion, persistence and offline handoff. These smoke tests cannot verify every task requirement. Check the screenshots and diff. The browser container receives a disposable project without Git metadata, cloud credentials or external network access. The model has no terminal tool.

Each completed round saves a checkpoint. GitHub keeps artifacts for seven days. A failed or cancelled job can resume on the original run from its most recent checkpoint with the same task, files and commit. In-progress work after that checkpoint is lost. Recovered successes must pass verification again. Up to three workflow attempts are supported. Choose a narrower task in a new run if the five-round repair budget runs out. Permissions are checked at round boundaries and before publication. Cancel the workflow in Actions to interrupt a running task.

An approved draft requires write access for contents and pull requests plus the repository setting allowing Actions to create pull requests. A clean GitHub-hosted job checks the selected paths and exact base, creates codenith/agent-RUN_ID and opens a draft against main. It does not merge, overwrite an existing branch or reopen a closed PR. A changed base or permission failure stops publication. If a branch was pushed before a failure, retries only reuse the identical commit tree. A verified proposal is still downloadable when PR creation is disabled.

## Preview 6 model gateway

The authenticated workspace API routes AI reviews to OpenAI, Anthropic or Gemini. Set server-only secrets OPENAI_API_KEY, ANTHROPIC_API_KEY or GEMINI_API_KEY and configure the corresponding OPENAI_MODEL, ANTHROPIC_MODEL or GEMINI_MODEL. Use IDs supporting the provider's chat compatibility endpoint and JSON output. Providers missing either binding are hidden. No key is bundled. Built-in jobs remain available with all keys unset.

Choose **Pin** to use one exact model or **Auto** to allow the listed models. The review task retains its legacy API kind gemini for compatibility. Legacy submissions default to Gemini. A pinned request supplies route as provider/model. Auto requires route auto and approved, an explicit array of IDs from the authenticated models list. Save and retry preserve that list. Removing a pinned model or changing an approved ID blocks the retry. At up to 12,000 bytes, Auto prefers Gemini, OpenAI, Anthropic. Larger jobs prefer Anthropic, OpenAI, Gemini. Network errors, timeouts, HTTP 408, 429 and temporary server errors can trigger a new attempt. Each provider has an eight-second deadline. Review proposals before applying.

For estimates, set each provider's INPUT_USD_PER_MILLION and OUTPUT_USD_PER_MILLION with its uppercase prefix, for example OPENAI_INPUT_USD_PER_MILLION and OPENAI_OUTPUT_USD_PER_MILLION. Configure both decimal rates in USD per million tokens for the selected model. The gateway multiplies reported input and output tokens by the rates and rounds to microdollars. It shows unpriced attempts separately. The estimate excludes discounts, tax, tier changes and extra provider charges. The provider invoice is authoritative. Daily per-account totals in model_cost survive workspace deletion. A worker interruption before recording a receipt may leave a counted request without a cost entry.

### Limits

The model_usage migration stores an account ID, UTC day and request count. Set CODENITH_DAILY_MODEL_LIMIT to an integer from 0 through 99999999 to cap hosted model calls per account per UTC day. Omit it to count requests without imposing a daily cap. An invalid value blocks hosted model requests. The server reserves a slot just before dispatch, including retries and provider failures. Built-in jobs and desktop requests do not consume this quota. The limit counts requests regardless of their price.

## Account archive

Choose Account, then Export account data. The download contains a JSON Lines header with format codenith-account-v1 followed by records tagged by section. It covers the profile, saved workspaces, task drafts, environment shortcuts, manual threads, retained sync checkpoints, jobs and model usage. Sign-in sessions, provider keys and active cloud machines are excluded. Private material contained in prompts or files remains in the archive. Store it securely.

Each page is scoped to the signed-in owner. The archive reads saved data in batches and does not lock projects, so avoid changing records on other devices while it runs. Large histories can take several minutes. The existing workspace-only JSON download remains available.

## Deployment health and recovery

Open Account and select Check now. The dashboard checks the authenticated /health endpoint every minute while visible and on reconnect. The endpoint returns release, database readiness, current account job counts and the check time. A 503 indicates storage or schema failure. It does not contact paid providers. For unattended monitoring, poll with a trusted service identity. Do not expose the database or trust client-supplied identity headers on a public server.

- If the cloud becomes unavailable, keep the tab open and copy unsaved edits locally. After service returns, check the workspace revision before saving. The status indicator keeps the time of the last successful check.
- If a deployment interrupts jobs, use Recover interrupted jobs in Account. This marks jobs older than 45 seconds as failed. Review the affected workspace and use Retry. Only the original revision is eligible. A model retry requires confirmation, uses the original approved models and can incur charges.
- Before an upgrade, choose Download saved workspaces. To recover, select that JSON under Restore a workspace, choose one project and supply a new name. Restoration uses ordinary file validation and never overwrites a workspace. The account JSONL archive is for inspection. To recover a thread, use Thread sync and restore a checkpoint.
- Apply migrations through 0032 before enabling writes on this release. If deployment fails, check the installed migrations and the health endpoint before retrying. Redeploy a known good build that enforces account epochs and supports the installed schema. Do not roll back to an older writer that bypasses deletion guards. Keep an offline copy of unsaved work until readiness returns.
- For help, open a GitHub issue with the build number, operating system, approximate time, visible error and reproduction steps. Keep project files, tokens, account exports and logs containing private text out of public issues.

### Delete a Codenith Cloud account

Export first. Under Account, expand Delete Codenith account, type DELETE and confirm. This clears workspace data, jobs, threads, checkpoints, drafts, environment shortcuts, profile, usage and GitHub sessions in one database transaction. A minimal record with the Site-scoped user identifier, random account version and closed flag persists to block delayed writes. Reopening creates a fresh account version and restores no data.

This action leaves local files, external accounts, provider records, remote Codespaces and independently downloaded copies untouched. Revoke external grants separately if needed. A request already transmitted to an external provider cannot be recalled.
