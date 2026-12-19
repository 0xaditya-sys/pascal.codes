# Codenith Cloud

Deploy this folder as a private ChatGPT Site with a Worker entry point and a D1 binding named DB. Use the Site's own .openai/hosting.json with project_id and "d1": "DB", run npm run build and npm run validate, then publish dist with the drizzle migrations. The project ID and credentials are deployment-specific. Never expose the Worker on an origin where callers can supply their own oai-authenticated-user-id header. The trusted gateway handles sign-in and sign-out. The default deployment is owner-only. Public release downloads do not include access to anyone else's hosted workspaces.

Use Node 24 and run node --test scripts/tests.mjs in this folder to test the worker. npm run dev runs a loopback-only demo with an in-memory identity and database. Never publish that server.

## Workspace jobs

Ten workspaces per account, 24 text files and 48 KiB of serialized files per project. Save before running. The worker scans unfinished work, trims whitespace or proposes literal replacements. It keeps the 50 latest jobs per project and shows the last 20. You can leave the page after submission. Reopen the workspace to review. Cancellation discards late results and cannot recall a model request. Interrupted short tasks expire and can be rerun. No shell, VM, package installation or arbitrary code execution is provided in the browser.

Optional Gemini reviews require server-only GEMINI_API_KEY and GEMINI_MODEL bindings. When selected, these send your task and all saved files to Google. Use a dedicated provider quota. Keep credentials and sensitive material out of files. The default installation has built-in jobs only. Model output is untrusted and always requires human review. Deleting the project deletes its stored job history.

## GitHub-hosted model

Maintainers can open Actions → Codenith Cloud Agent → Run workflow on main. Enter a public source path (up to 24 KiB) and a public question. The runner loads Qwen2.5-Coder 1.5B via Ollama and gives Codenith a disposable copy of that file in read-only Ask mode. Download Codenith-review from the run for the answer. GitHub runs separately from hosted workspaces. Inputs, logs and results may be public. Never enter secrets. No provider key is required. The workflow cannot commit changes.

## Preview 2 development

Choose **GitHub** in a workspace and enter the public owner/repository and a source file path. Optionally choose a branch, tag or commit. The Worker requests just the file via the GitHub Contents API without forwarding any account headers. GitHub receives the requested repository, path and revision. The imported UTF-8 text is a local draft until you choose **Save**. The displayed short ID refers to the file blob. Public rate limits apply. Private repositories, repository sync and pushing changes are outside this first increment.
