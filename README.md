# Codenith

Codenith is a standalone desktop AI editor built on this Code - OSS fork. Its **Agent**, **Split** and **Editor** controls live in the title bar. The desktop app includes the model client, workspace tools, editor integrations and review UI. No separate Codenith extension or marketplace account is needed.

## Downloads

[Windows setup, portable, Web, Cloud and Review](https://github.com/0xaditya-sys/pascal.codes/releases/tag/v1.0.0) · [All GitHub releases and checksums](https://github.com/0xaditya-sys/pascal.codes/releases)

Verify the checksum and extract the entire archive before launching Codenith.exe or opening index.html. The Windows portable build is unsigned and updates manually. Start in a trusted project with Local Tools. Connect a model from Agent when you want model-backed tasks. For cloud sync, use your own private deployment.

## Preview 5 development · Model controls

These features are in the desktop source build. The published Preview 4 installers contain the Graphite release described below.

1. Open **Settings → Model Settings** and choose a provider. **Installed Ollama models** lists models from the local Ollama server on port 11434. You can still enter the model ID manually.
2. For a compatible server, choose **Custom chat endpoint** and enter a full URL such as `http://127.0.0.1:1234/v1/chat/completions`. Use HTTPS and a key for a remote server. Review the destination before confirming. Keep secrets out of URLs. Codenith stores the key separately for that endpoint and removes its previous custom key when you switch endpoints. Custom servers must accept Chat Completions requests with JSON output. They remain outside Auto.
3. Open **Model Controls** to adjust one model at a time. Enable reasoning effort only for OpenAI or custom models that accept `reasoning_effort`. Fast Tab omits effort. **Text only** excludes image requests. A context window of 2,048 to 2,000,000 tokens enables a conservative check using serialized UTF-8 bytes plus framing overhead. This can reject prompts that would fit a provider tokenizer, particularly images. The app preserves the prompt and leaves room for 128 to 2,048 output tokens, with a 192-token maximum for Fast Tab. Clear the field to use the previous behavior.
4. Configure each built-in cloud model, then open **Auto Routing**. Approve the providers for this window. Adaptive routing favours speed on short text and quality on images or long prompts. You can prioritise either explicitly. A model's speed or quality preference changes its rank. Auto skips models that cannot fit the request and only retries temporary failures before a response. Each attempt counts. Picking a provider pins it again. Tab stays on the selected provider.
5. Use **Cloud Budget → Set model prices** for per-million input and output prices in USD. This leaves the spending limit unchanged. The chat and worker turn meters update during generation and use provider token counts when available. Otherwise they show an estimate based on roughly three bytes per token. An unpriced attempt makes the total price unavailable. Failed attempts and missing usage can make estimates differ from the shared budget, which retains uncertain reservations. These figures are estimates of model costs only. Ollama shows zero API cost.

## 1.1.0-preview.4

[Windows x64 installer](https://github.com/0xaditya-sys/pascal.codes/releases/download/v1.1.0-preview.4/Codenith-1.1.0-preview.4-user-setup-x64.exe) · [Portable Windows x64](https://github.com/0xaditya-sys/pascal.codes/releases/download/v1.1.0-preview.4/Codenith-1.1.0-preview.4-windows-x64.zip) · [SHA256SUMS.txt](https://github.com/0xaditya-sys/pascal.codes/releases/download/v1.1.0-preview.4/SHA256SUMS.txt)

### Graphite and the redesigned Agent workspace

- Agent, Split and Editor share a neutral dark palette across the menu bar, Explorer, editor, terminal, chat and settings. Existing colour overrides are preserved.
- Start a conversation from the project sidebar. The centred composer shows the project above the prompt and the work location below it. Trusted Git projects also show the current branch when available.
- Choose **New Worktree** to review the assignment before starting work. The compact Editor chat keeps the active tab visible.

This Windows preview is unsigned. Check the SHA-256 digest before running setup. Back up your profile and close Codenith before upgrading. Portable users should extract the entire archive into a fresh folder. Stable 1.0.0 stays on its own update channel. Web, Cloud and Review are unchanged from Preview 3.

## 1.1.0-preview.3

[Windows x64 installer](https://github.com/0xaditya-sys/pascal.codes/releases/download/v1.1.0-preview.3/Codenith-1.1.0-preview.3-user-setup-x64.exe) · [Portable Windows x64](https://github.com/0xaditya-sys/pascal.codes/releases/download/v1.1.0-preview.3/Codenith-1.1.0-preview.3-windows-x64.zip) · [SHA256SUMS.txt](https://github.com/0xaditya-sys/pascal.codes/releases/download/v1.1.0-preview.3/SHA256SUMS.txt)

The three preview installers and desktop binaries are unsigned. Back up your profile before installing. Stable 1.0.0 stays on its own update channel. Install Preview 3 directly to opt into previews.

| Version | Source | Build suite executions | Windows desktop checks | Installer and installed app checks |
| --- | --- | ---: | ---: | ---: |
| Preview 1 | [2b9d7e2](https://github.com/0xaditya-sys/pascal.codes/commit/2b9d7e2eddac4ec95923a986e9c7a65594283076) | 299 | 43 | 9 |
| Preview 2 | [1176e92](https://github.com/0xaditya-sys/pascal.codes/commit/1176e92662039d83e8babeddc9da811e668abc05) | 301 | 44 | 9 |
| Preview 3 | [c3fc04e](https://github.com/0xaditya-sys/pascal.codes/commit/c3fc04e9225d1da9ab109dcf6c8a1a86f059b06c) | 305 | 44 | 9 |

The [combined run](https://github.com/0xaditya-sys/pascal.codes/actions/runs/51325586122) passed the build and Windows checks for all three revisions. GitHub initially rejected the Preview 1 tag. The [publication retry](https://github.com/0xaditya-sys/pascal.codes/actions/runs/51327924503) used the same tested artifacts. Public downloads for all three releases were checked against their SHA-256 digests. Counts include repeated tests. Windows interaction tests use fixtures. Cloud tests simulate external providers and payments. Model checks also ran separately with live Ollama.

[Preview downloads](https://github.com/0xaditya-sys/pascal.codes/releases/tag/v1.1.0-preview.3) · Agent checkpoints, parallel candidates and runtime checks

Open the command palette in a trusted workspace.

- **Continue Interrupted Task** starts a fresh request after you review pending proposals. The local journal recovers eligible changes up to one million characters within the workspace history budget. It never reruns tools or restores prior approvals. Reattach any special context.
- **Restore Last Change Set** checks disk and editor versions before submitting one undoable bulk edit. Later manual edits block restoration. Use per-file recovery for new files.
- **Reproduce, Repair and Verify** runs a check in an offline Docker copy. On failure, decide whether to share output for repair, then approve an isolated rerun. Select Node test coverage to capture execution evidence. The model cannot apply the fix directly.
- **Find a Project Check by Goal** ranks allowed commands. Confirm the actual command before execution. **Edit and Implement Latest Plan** lets you revise the plan before starting work.
- **Run Specialist Agents** starts up to three separate Git worktrees for investigation, implementation, testing or review. **Compare Two Implementations** sends one task to two selected models. Open each thread to test and choose a proposed patch. Worker worktrees are temporary and require a Git commit.

## 1.1.0-preview.2

[Preview downloads](https://github.com/0xaditya-sys/pascal.codes/releases/tag/v1.1.0-preview.2) · Repository search and instructions

- Search locally with `/exact Order.create` or `/regex Order[.]create`. Both are case-sensitive and return line citations. Regex runs in a terminable background worker. Results are limited to 60 lines and a 128 MiB scan budget. Eligible project discovery now covers up to 100,000 paths.
- Attach a nested file to include its ancestor AGENTS.md guidance. Use @rule:team/style to request team/style.mdc. Automatic description matching uses significant prompt terms and respects explicit glob scopes. The activity log explains each choice.
- Within a live session, up to twelve older turns now contribute short excerpts alongside four recent turns. A turn with a source outside the current file list is omitted. Reloading restores up to 14 turns per thread. Review project rules and chat content before using a remote model.
- Use Edit Personal Coding Instructions from the command palette for profile-wide model guidance. A .codenithignore file in your home folder excludes relative paths across local projects. Repository rules cannot reopen these paths.

## 1.1.0-preview.1

[Preview downloads](https://github.com/0xaditya-sys/pascal.codes/releases/tag/v1.1.0-preview.1) · Predictive editing

- Rename an identifier in one edit in a trusted project, then press Alt+] to preview related uses. Automatic Tab also offers a short-lived jump hint on function renames. Choose a location with Enter. Review the inline rewrite before accepting it with Tab. Escape dismisses the preview. Native undo is per accepted change.
- Predictions use bounded local text matches, including tests and current buffers. Up to 512 nearby code files are checked. Similar names can be unrelated. Review every match.
- Standard Tab can rewrite text on both sides of the cursor, and infer named JS/TS imports from a unique sibling export in small directories. Fast Tab stays insertion-only. With a provider configured, standard completions include the last rename in that file and nearby error messages. Local destination lookup does not send other files to a model.

## 1.0.0

[Windows user setup](https://github.com/0xaditya-sys/pascal.codes/releases/download/v1.0.0/Codenith-1.0.0-user-setup-x64.exe) · [Portable Windows x64](https://github.com/0xaditya-sys/pascal.codes/releases/download/v1.0.0/Codenith-1.0.0-windows-x64.zip) · [Checksums](https://github.com/0xaditya-sys/pascal.codes/releases/download/v1.0.0/SHA256SUMS.txt)

### Workspace

Choose **Agent**, **Split** or **Editor** in the title bar. White replaces Forest as the default accent. Existing Forest and Violet preferences fall back to White. On light surfaces the controls use dark text and outlines. Use Appearance to change the accent, palette or editor behavior.

### Project conventions

In a trusted local project, create a file such as `.cursor/rules/frontend.mdc` or `.codenith/rules/frontend.mdc`.

```md
---
globs: ["src/**/*.{ts,tsx}", "ui/**/*.js"]
alwaysApply: false
---
Keep component props explicit. Include an accessibility check when changing a form.
```

The desktop model reads matching rules for attached files, file context, search matches and subsequent file reads. A rule with `alwaysApply: true` applies without a file match. Supported glob forms include comma-separated patterns, inline lists and simple YAML lists. Manual rules remain available in `/commands`. Activity shows the paths of applied rules. Root AGENTS.md remains supported. Review project content before trusting a repository. Matching text can be sent to your selected model.

Use `/commands` to browse commands and rules, or type `/team/audit Check the release notes` to insert `.cursor/commands/team/audit.md` or `.codenith/commands/team/audit.md` with your additional request. A picker disambiguates duplicate names. Review the draft before sending. Subfolders under commands and rules can be eight levels deep. Names use letters, digits, underscores and hyphens. The picker limits discovery to 256 files and 256 folders. Exclusions and link checks apply. Automatic rule context is capped at 6,000 characters per rule and 12,000 characters per turn. Full YAML evaluation, model-selected rules and arbitrary executable commands are outside this implementation.

### Review and updates

The local PR reviewer supplies numeric examples around supported JavaScript and TypeScript comparisons and min/max bounds. It never executes the patch. Model findings need human review. See the [review guide](build/codenith/REVIEW.md).

Windows User Setup upgrades from Preview 8. Stable installations select stable releases automatically. The updater rechecks setup files in 1 MiB chunks at exit. The portable version updates manually. Verify SHA256SUMS.txt before installing. Check the release notes for the actual signing status. The Windows build can sign the app and installer using the GitHub Actions secrets WINDOWS_CERTIFICATE_BASE64 and WINDOWS_CERTIFICATE_PASSWORD. Missing credentials allow an unsigned build for this release. A failed signing or verification step blocks publication. For rollback, back up your profile and reinstall an earlier verified package.

## 1.0.0 Preview 8

[Windows user setup](https://github.com/0xaditya-sys/pascal.codes/releases/download/v1.0.0-preview.8/Codenith-1.0.0-preview.8-user-setup-x64.exe) · [Portable Windows x64](https://github.com/0xaditya-sys/pascal.codes/releases/download/v1.0.0-preview.8/Codenith-1.0.0-preview.8-windows-x64.zip) · [Checksums](https://github.com/0xaditya-sys/pascal.codes/releases/download/v1.0.0-preview.8/SHA256SUMS.txt)

Start from the project launcher. In Editor, use the right chat dock or press **Ctrl+I**. The three-dot menu collects conversation actions, project commands and tools.

| Action | Shortcut or command |
|---|---|
| Find a past prompt, answer or checkpoint in the current folder and jump to that turn | Ctrl+Alt+H or `/history` |
| Cycle chat modes while in chat | Ctrl+. |
| Move between chat tabs | Ctrl+Alt+Left or Ctrl+Alt+Right |
| Start fresh or fork the current conversation | `/new` or `/fork` |
| Rename a chat | `/rename` |
| Open Markdown in an unsaved editor, then choose where to save | `/export` |
| Insert a project command or rule for review | `/commands` |

To branch from an earlier exchange, use the fork control on that turn. The branch keeps conversation text and citations. It does not roll back the working tree or copy approvals, tool logs or pending changes. Review exported content for secrets before sharing it.

Project commands live in `.cursor/commands` or `.codenith/commands` as Markdown files, for example `audit.md`. Use `.mdc` files in the corresponding rules folders. Select a file to append its text to the draft in a trusted local folder. Check the text before sending or syncing a draft. Names use letters, digits, underscores and hyphens. The picker shows up to 256 files, respects project exclusions and limits drafts to 16,000 characters. It supports direct children and manual insertion only. It does not evaluate rule front matter or run commands automatically.

These interactions cover specific Cursor-style workflows. Hosted models, accounts, extensions and backend services have their own compatibility and availability limits. The Windows x64 preview remains unsigned. User Setup supports verified automatic updates on exit. Portable builds require a manual update. For rollback, back up your profile and reinstall a previous verified package.

### Reproduce the local search benchmark

After compiling the client, run `node build/codenith/index-benchmark.mjs`. The [Windows and Linux workflow](https://github.com/0xaditya-sys/pascal.codes/actions/workflows/codenith-index-benchmark.yml) also compiles the index independently. The benchmark creates 2,048 TypeScript files in 64 temporary packages and one excluded file. It checks exact first results and source locations across 20 lookups, verifies that warm searches do not reparse unchanged files, then replaces one declaration and checks for stale results. It never scans your working directory.

| Runner | Scan | Cold symbol lookup | Warm median | Warm p95 | Correct first result |
|---|---:|---:|---:|---:|---:|
| Windows Server 2025 | 51 ms | 270 ms | 113 ms | 121 ms | 20/20 |
| Ubuntu 24.04 | 27 ms | 132 ms | 45 ms | 55 ms | 20/20 |

These [Preview 8 observations](https://github.com/0xaditya-sys/pascal.codes/actions/runs/51277871434) are rounded. The [earlier baseline](https://github.com/0xaditya-sys/pascal.codes/actions/runs/51265932795) measured warm medians of 697 ms on Windows and 160 ms on Ubuntu. Each platform reparsed one file after one edit. Timing varies with the machine, filesystem and project. The checks measure local symbol retrieval only.

### Verify published updates

On a connected machine with Node 24, run `node test/codenith/public-update.mjs`. This downloads the current eligible setup to a temporary directory through the preview feed, compares the SHA-256 digest with the public checksum file, checks the launch arguments using a recording stub and removes the download. The separate Windows release job runs real setup and upgrade tests in a disposable profile.

## 1.0.0 Preview 7

[Windows user setup](https://github.com/0xaditya-sys/pascal.codes/releases/download/v1.0.0-preview.7/Codenith-1.0.0-preview.7-user-setup-x64.exe) · [Portable Windows x64](https://github.com/0xaditya-sys/pascal.codes/releases/download/v1.0.0-preview.7/Codenith-1.0.0-preview.7-windows-x64.zip) · [Checksums](https://github.com/0xaditya-sys/pascal.codes/releases/download/v1.0.0-preview.7/SHA256SUMS.txt)

### Start and editor

Launch without a project to open a local folder, clone a Git repository, connect to an SSH project or reopen a recent workspace. Sign in opens your private Codenith Cloud account. Explicit file and folder opens go straight to work. The default window restore behavior is now set to none. An explicit user preference takes precedence.

New projects start in Editor. The file tree and its navigation controls are on the left. Use the shortcuts in an empty editor for a new chat, terminal, file search or browser. The right pane puts chat tabs, mode and model controls, context, voice and a draft above your conversation. Start a new chat to see Past Chats. Select a tab or use history to return to a previous thread. The title bar lets you switch between Agent, Split and Editor.

### Workspace and appearance

Use **Agent** to start a conversation, search threads or review the inbox. **Split** keeps the agent on the left beside the file explorer and code editor. It needs at least 960 pixels of window width for the three panes. **Editor** keeps the assistant in the editor sidebar. Unsent text follows you across modes.

In **Settings → Appearance**, choose Light or Dark and pick Forest, Teal, Blue, Violet, Rose or Amber. Turn off editor theme matching to keep your existing code theme. Midnight, high contrast and custom palettes remain available.

Cloud, the mobile companion and offline Web have a color mode and accent picker. System mode follows your device. The picker saves only the mode and accent in local browser storage when available.

### Windows setup and updates

Run the unsigned x64 user setup to install under %LOCALAPPDATA%\Programs\Codenith or choose an empty directory. Use a separate folder from a portable copy. Verify the release asset against SHA256SUMS.txt before installing. Setup registers a Start menu entry and offers a desktop shortcut. Uninstall through Windows Installed apps. Profiles and projects are kept separately.

The installed app checks the public GitHub releases feed 30 seconds after startup and every six hours. Preview installations follow newer previews and stable releases. Stable installations follow stable releases. The updater accepts an exact setup name from this repository, checks byte count and GitHub's SHA-256 asset digest, rechecks staged bytes on quit and starts per-user setup. Windows can show a notification when the download is ready. Finish work, quit normally and let setup finish before reopening. Interrupted transfers are retried at the next check. This relies on GitHub and the release publisher, without an Authenticode signature.

If setup fails, start Codenith and check again. To repair an installation, rerun the verified setup in its existing directory. To return to Preview 6, keep the user profile, uninstall the Preview 7 application and extract the [previous portable build](https://github.com/0xaditya-sys/pascal.codes/releases/tag/v1.0.0-preview.6) to a separate empty folder. Back up your profile first. There is no automatic rollback.

Use **Settings → Windows updates** or **Codenith: Check for Updates** in the Command Palette to check and stage a newer version now, or enable or disable automatic checks. Disabling cancels a pending automatic installation. Portable builds open GitHub Releases instead. Use the CLI with Node 24 to check the portable archive manually, for example `node build/codenith/check-updates.mjs 1.0.0-preview.7 preview`.

## 1.0.0 Preview 6

[Preview 6 downloads and checksums](https://github.com/0xaditya-sys/pascal.codes/releases/tag/v1.0.0-preview.6) · [Integration and Windows run](https://github.com/0xaditya-sys/pascal.codes/actions/runs/50649317331)

### Workspace and settings

Switch between **Agent** and **Editor** in the title bar. **Getting started** helps you choose a folder, review trust and pick Local Tools or a model. Draft an exploration fills an empty composer without submitting. Use **@** to attach context. Use **Esc** to dismiss a dialog.

Choose **Settings** in the sidebar, the sliders button in the collapsed view or **Ctrl+,** while the assistant has focus. Search by name or category, then press the down arrow to reach the first match. Manage providers, routing, Tab completion, budget, request limits and workspace trust. The Editor section opens the native keyboard shortcuts, color themes, layout or settings editor.

**Appearance** previews Graphite, Midnight, Paper, High contrast or Custom. Choose 13–18 px text, system, humanist, monospace or editor fonts, compact spacing, a wider reading column, reduced motion and an optional Ctrl/Command+Enter send shortcut. Save applies the choices to both assistants in the local desktop profile. Reset previews the defaults. The source editor has separate settings and new defaults for the Modern dark and light themes.

**Import theme JSON** accepts a file up to 1 MiB like `{"background":"#141922","foreground":"#f3f6ff","accent":"#ffbf80"}`. A VS Code theme JSON can instead specify editor.background, editor.foreground and textLink.foreground or focusBorder inside colors. Use literal six-digit hex values with at least 4.5 to 1 contrast against the background. Includes, scripts and token rules are ignored.

### Moving from VS Code

Choose **Settings → Import from VS Code → Import settings.json**. Select a local JSON or JSONC settings file up to 1 MiB. Review supported fonts, indentation, wrapping, cursor, whitespace, accessibility, minimap, zoom and workbench display settings. Check the values you want and confirm. Changes apply to the current user profile. Unsupported keys, credentials, executable paths and workspace trust settings are excluded.

For extensions, choose **Install extensions from VSIX** and select compatible local packages from trusted publishers. This build does not bundle a marketplace or copy extension state. Extensions can run code on your computer.

## 1.0.0 Preview 5

[Preview 5 downloads and checksums](https://github.com/0xaditya-sys/pascal.codes/releases/tag/v1.0.0-preview.5) · [Cloud setup](codenith-cloud/README.md#100-preview-5--companion-and-live-apps)

### Voice, mobile companion and live apps

In Windows Agent or Editor, choose **Voice input** and **Listen**. Confirm each microphone session. One phrase is processed locally using the installed Windows desktop recognizer with a 20-second limit. Choose **Cancel** to stop. If Windows speech recognition or a microphone is unavailable, type a phrase into the same review field. No audio is stored by Codenith.

Windows and offline Web offer three voice modes. **Dictation** keeps your words. **Code** converts English punctuation and layout phrases such as `const count equals one semicolon new line` into editable code. **Commands** recognizes *explore project*, *find todos*, *search for*, *find symbol*, *look up docs for*, *write code for*, *add tests for*, *explain* and *fix*. Unrecognized commands stay out of the draft. Add the result to the composer, review it and send separately. Normal provider and tool approvals apply.

For remote control, deploy Codenith Cloud with migrations through 0032 and open **Mobile & live apps** on a signed-in phone or computer. **Agents** starts scans, whitespace fixes and configured model tasks. Monitor jobs, cancel or retry, and review each change before applying it to Cloud or rejecting it. **Alerts** shows activity and supports optional Web Push with VAPID credentials. The offline Web download handles local drafts without a Cloud account.

**Live apps** runs a saved, self-contained HTML file with inline CSS and JavaScript. Select a private preview or a signed-in link, review its source and set an expiry from 15 minutes to one day. Publish revisions explicitly or revoke the URL. This feature requires the private Cloud deployment and does not expose a desktop port.

### Voice drafts and mobile handoff

Open Codenith Web on a phone or desktop. Choose **Start a new draft** or import an existing thread. Select a language, tap **Dictate**, and review the transcript. **Add to draft** appends the reviewed words. **Discard** clears the transcript. Leaving the tab stops the microphone. Switching threads discards uninserted speech.

Dictation requires a browser with on-device recognition, microphone permission and an installed local language pack. There is no fallback to a remote recognition service. Type in the draft if local recognition is unavailable. Speech stays in the browser and does not trigger commands.

Choose **Save prompt** to export a JSON file with only the draft. Transfer the file privately. In desktop Agent, open **Projects and cloud → Import web prompt** in a trusted project. Review the text and select **Append to draft**. The existing draft is preserved. Sending is a separate action. **Save thread** still includes the conversation and is intended for reopening in Web.

## 1.0.0 Preview 4

[Preview 4 downloads and checksums](https://github.com/0xaditya-sys/pascal.codes/releases/tag/v1.0.0-preview.4)

### Browser and visual development

Open **Toggle Preview** in Agent with a trusted local project. Enter the URL of a running development server. The live pane follows the app's own hot reload. **Inspect** opens an independent session. Use **Click** to interact, the arrows to scroll, and **Capture** to update the screenshot after asynchronous changes. Clicks can change real local data.

- **Select** an element and expand **DOM and computed CSS**. Move to its parent or children, inspect typography and spacing, and try colors, padding, margins, gap, font size or radius. **Reset element** undoes these overrides. **Add to Prompt** drafts the selected text, selector, changes and note for a code review. Temporary styles do not edit files.
- Enter a note and choose **Pin note** to mark up to ten locations. **Save PNG** confirms a new file in the project root with numbered pins and a legend. Pins are fixed to screenshot coordinates. Clear them after content moves.
- **Screenshot to code** asks before attaching the image and prepares an editable request. Review private content, choose a vision-capable provider and send when ready. A provider may charge for images. The screenshot is held in memory for the next request. Only the attachment name enters local turn metadata. Use **@image** for an existing design file. Review each proposed change before applying it.
- Under **Visual and UI tests**, set a baseline, make a change, capture again and compare. Pink marks pixels whose largest channel change exceeds 8 out of 255. The comparison excludes pins. **Expect selected text** records up to 16 visible elements by DOM position, selector and text. **Run checks** reruns these assertions without clicking. Reload and inspect the same URL to retest a fix. Changing page address or viewport clears the local test set. Animations and updated data can affect results.
- **Image studio** creates a two-color PNG banner offline. **Generate image** optionally sends just the reviewed prompt to a local Stable Diffusion WebUI API on port 7860 for a 512 × 512 PNG. Start a trusted local service with its API enabled first. Generation times out after two minutes. Saving an image is a separate confirmation. PNGs for saving and attaching are limited to 2 MiB.

### Responsive browser previews

In Agent, open **Toggle Preview** and enter a local development URL on localhost or 127.0.0.1. Choose **Fit** to follow the pane, **Phone** for 390 × 844, **Tablet** for 768 × 1024 or **Desktop** for 1024 × 720. Use **Rotate viewport** to swap dimensions. The page lays out at the chosen CSS pixel size and scales down to fit. This checks breakpoints with the desktop browser engine. Device hardware, touch events and mobile user agents are outside this preview.

**Inspect** opens an isolated local session at the selected size. Fit uses 1024 × 720 for inspection. Changing size or rotation starts a fresh inspection session, clearing unsaved page state and the selected element. Capture again to refresh the screenshot, console and **Network** list. The list keeps up to 30 events with method, resource type and status or error. It excludes URLs, headers and bodies. Logs stay out of **Add to Prompt**. The inspector only permits requests to the opened local origin.

## 1.0.0 Preview 3

[Preview 3 downloads and checksums](https://github.com/0xaditya-sys/pascal.codes/releases/tag/v1.0.0-preview.3) · [Preview 2](https://github.com/0xaditya-sys/pascal.codes/releases/tag/v1.0.0-preview.2)

### Agent workspace

Use **Agent** for the full workspace or **Editor** for the docked assistant. Ctrl+Alt+A (Cmd+Option+A on macOS) switches between them. The current thread, prompt and queue follow you.

| To do this | Use this control |
| --- | --- |
| Keep a conversation in view while starting another | Choose **New thread beside this one** in the header. Hover over a thread in the active project and choose **Open beside** to add another. |
| Follow several conversations | Keep up to two side panels open. Each shows the latest 14 turns and has its own draft. **Continue here** swaps the chosen thread into the main composer. Only the active composer sends requests. |
| Monitor delegated work | Use **Parallel** to start up to three agents. Expand **Agents** to see progress, request counts, results and pending edits. Stop an individual worker or confirm **Stop agents** on the parent thread. |
| Return to the parent | Choose the back arrow or **Attach Result to Parent Thread** to include context from a finished worker. Closing its side panel leaves the worker running. |
| Inspect code before applying | Choose **Inspect changes** on a file to compare selected edits. Use the arrows to move between ranges or **Editor** for the full diff. Changing the selection closes the previous comparison. |
| Work alongside a local site | Choose **Toggle Preview**, enter a local address, then **Expand browser** to use the whole workspace. Close the panel to reveal side conversations again. |

#### Checkpoints and restoration

Use the restore icon below a completed prompt to name a conversation checkpoint. Choose **Checkpoints**, jump to the named turn and select **Restore in new thread**. This starts a separate conversation with up to 14 turns through that point. The original thread stays intact. The new thread excludes approvals, file changes, tool permissions and check output. Checkpoints share the local history limits of 40 threads and 14 turns per thread.

For files, **Checkpoints** also lists applied edits. Inspect the comparison and choose **Restore** for an individual file. Confirm the operation. If the saved copy or editor buffer no longer matches, Codenith keeps your changes. Local recovery stores up to 4 MiB of complete file pairs, prioritizing pending proposals. Save project work in Git for long-term recovery.

In Agent, choose **Review** in the project sidebar to see threads with pending edits that have finished running. **Running** shows active tasks. Search narrows either list by project name, title or last answer. Open a thread to review it. Change filters without changing the active thread, interrupting a worker or discarding the prompt. The counters update as tasks finish and reviews close.

### Follow a task in Agent or Editor

Open **Activity** to jump to an earlier turn or see the latest step. **Plans** lists plan summaries, **Checks** opens local or isolated output, and **Changes** jumps to the file and its review controls. Choose the same tab again or press Escape to close the list. The thread and composer stay open.

While Agent is replying, use **Steer** to redirect a supported model immediately or **Queue** to send a separate instruction after the reply. Queue up to five text messages per thread, each up to 16,000 characters. Each runs as a separate task with its own model allowance and potential provider charges. Use the × beside a message to remove it. Run `/test` and `/isolate` separately with approval.

The queue pauses if you leave the thread, stop the task, hit a limit, encounter a request error or have edits to review. Changes to the model or attachment context also pause automatic sending. Return to the thread, review any pending edits, clear attachments and choose **Resume queue** in Agent mode to continue with the current settings. Queued messages are held in memory and disappear on reload. When another thread is running, the composer button takes you to that thread. Stop is available there.

## 1.0.0 Preview 2

[Download Preview 2](https://github.com/0xaditya-sys/pascal.codes/releases/tag/v1.0.0-preview.2) for Windows x64. Open a trusted local project in Agent mode.

### Search and attach context

| In the composer | What happens |
| --- | --- |
| `/symbol authenticate` | Find declarations by name or prefix, preferring exact matches. Click a source to jump to its file and line. |
| `/docs recovery` | Search documentation sections, including Markdown headings. |
| `/search where does login happen?` | Find relevant local code by terms and related concepts. |
| `@#authenticate` | Pick a declaration with the keyboard or mouse. Add a question. The declaration is read again when you send. |
| `@file:auth`, `@folder:lib`, `@image:screen` | Filter the mention picker by type. Plain `@` also lists project docs, Git changes, diagnostics and earlier threads. |
| `/embed session expiry` | Explicitly request local Ollama embeddings using nomic-embed-text. |

Symbol, documentation and ordinary text search run offline. Declaration detection uses syntax patterns and can miss language-specific constructs. A source link identifies retrieved context. It does not verify the model's answer. Sources for search results include the start line of a matching section. Run the query again if files move.

Choose up to two PNG, JPEG or WebP files of at most 2 MiB each with a vision-capable provider. Sending includes the selected images in the model request. Image citations reopen eligible files on disk. Image bytes stay out of the text index. Explicit context notes share a 16,000-character budget. File lists prioritize attachments and search hits within 900 paths and approximately 16,000 characters.

The local scan covers up to 24,000 eligible files and 8,000 directories, with a 256 KiB text-file limit. Ranking continues beyond the 16 MiB or 24,000-chunk parse cache, stopping at a 64 MiB batch boundary. The index checks file identity and timestamps on each search. Files outside the in-memory cache are parsed again. Each file contributes up to 512 sections of 1,500 characters each. Search returns up to six excerpts. Watch the index status for limited coverage.

Nested `.gitignore`, `.cursorignore` and `.codenithignore` files apply alongside built-in exclusions. The next request drops missing and newly excluded sources from retrieval and omits recent turns citing those paths. This cannot retract earlier transmissions or scrub manually pasted content. Check attached threads, selections and images before sending.

## 1.0.0 Preview 1

[Download Preview 1](https://github.com/0xaditya-sys/pascal.codes/releases/tag/v1.0.0-preview.1) to try the Editor changes. The [0.9.0 stable build](https://github.com/0xaditya-sys/pascal.codes/releases/tag/v0.9.0) remains available for regular use.

### Editing and reviewing

Open an eligible saved file in a trusted workspace. Use the Command Palette to find the following Codenith commands. On macOS use Cmd for Ctrl and Option for Alt.

| Action | Shortcut or command |
| --- | --- |
| Request a multiline prediction from the selected model | Alt+Backslash |
| Accept the visible suggestion | Tab |
| Accept just the next word or line | Alt+Shift+Right or Alt+Shift+Down |
| Give an instruction for a selection or the current file | Ctrl+Alt+K |
| Pick an error or warning and edit its proposed instruction | Edit a Diagnostic |
| Propose changes across up to eight saved files | Edit Selected Files |
| Jump to the previous or next pending file | Ctrl+Alt+[ or Ctrl+Alt+] |
| Move between changed regions across pending files | Ctrl+Alt+Shift+[ or Ctrl+Alt+Shift+] |
| Undo the last editor operation | Ctrl+Z |
| Choose an applied edit from this thread | Undo Reviewed Edit |

Select an AI provider for Tab predictions. Moving the cursor, selecting text or editing cancels an outstanding prediction. Fast Tab only inserts. Standard replacements must match the current suffix. Review the proposed diff before applying instructions. Adjacent rewrites with equal line counts can be selected line by line in a single block of up to 60 lines. Existing multi-block reviews keep their original groups. Apply each file separately.

**Edit Selected Files** accepts a local literal instruction such as `replace "oldApi" with "newApi"`. For other prompts a connected model receives the selected files (up to 48,000 serialized characters) and your instruction. Ambiguous matches, overlaps and edits outside the selection are rejected. The diagnostic command pre-fills an editable instruction and selects the affected lines. Check the message for private material before sending.

In Agent mode, **Undo Reviewed Edit** can reverse a change while keeping separate saved changes. It refuses overlapping or unsaved manual work. Removing a newly created file still requires an exact checkpoint match and confirmation. The Windows replay uses deterministic model responses to check editing behavior. Timing from this fixture measures editor response overhead and excludes real provider inference.

## 0.9.0 stable

[Download 0.9.0](https://github.com/0xaditya-sys/pascal.codes/releases/tag/v0.9.0) for Windows x64, offline Web, self-hosted Cloud and PR review. [Cloud operations and support](codenith-cloud/README.md#operations-and-support) covers workspace and team recovery, incident holds, usage reconciliation, provider checks and support reports. Upgrade both workers together after applying migrations through 0031. Billing remains a sandbox or Stripe test integration. Windows is unsigned and updates manually.

## 0.9.0 Preview 8

[Codenith Cloud team controls](codenith-cloud/README.md#team-controls-in-preview-8) add Cloudflare Access SSO, SCIM user provisioning, configurable audit retention and exports, team-funded model allowlists, privacy controls, managed MCP credentials and downloadable admin reports. Removing the last directory grant revokes unattended access and cancels running jobs. Upgrade both workers with migrations through 0030. The release includes no hosted tenant or credentials.

## 0.9.0 Preview 7

[Personal and team subscriptions](codenith-cloud/README.md#plans-and-invoices-in-preview-7) in Codenith Cloud include test invoices, monthly shared request budgets, per-member caps and in-app alerts. Track attempts and estimated costs by project and model. Apply migrations through 0028. Choose the built-in simulator or connect a Stripe test account. This preview cannot take live payments.

## 0.9.0 Preview 6

[Run headless jobs](codenith-cloud/README.md#headless-jobs-in-preview-6) with the public automation API, JavaScript SDK and CLI. Follow live status events, cancel work or download a private review artifact with a scoped token. The Cloud package includes a GitHub Actions example. Apply migrations through 0026 and update both workers.

## 0.9.0 Preview 5

[Shared settings in Codenith Cloud](codenith-cloud/README.md#shared-settings-in-preview-5) let owners manage rules, skills, hooks, plugins, MCP servers and searchable knowledge. Projects inherit team settings. Review effective permissions and restore earlier versions. [Project memory](codenith-cloud/README.md#project-memory-in-preview-5) has separate history and deletion controls. Upgrade the private dashboard and automation worker together after applying migrations through 0024.

## 0.9.0 Preview 4

[Share projects in Codenith Cloud](codenith-cloud/README.md#team-workspaces-in-preview-4). Select saved files, invite teammates and assign tasks. Discuss proposals, steer a live audit or cleanup and transfer review to a second person. Approval updates the shared copy. Upgrade both workers and apply migrations through 0022.

## 0.9.0 Preview 3

[Delegate from GitHub Issues, Slack, Linear, Jira Cloud or Microsoft Teams](codenith-cloud/README.md#delegation-with-replies). Each signed command starts an audit or proposes whitespace cleanup on saved files. The originating thread receives progress and completion status. Review the result privately, then approve sharing a specific pull request link. Configure migration 0020 and provider credentials on the automation worker before connecting a channel.

## 0.9.0 Preview 2

Run an audit or propose whitespace cleanup when a GitHub issue opens, a workflow fails, a signed webhook arrives or your daily local time comes around. Open **Background agent → Event subscriptions and schedules** in the private Cloud dashboard. [Deploy the automation worker](codenith-cloud/README.md#external-events-and-daily-schedules) with a shared D1 binding and migration 0018. Pause deliveries or remove a subscription at any time. Review proposals before applying changes.

The [PR reviewer](build/codenith/REVIEW.md) now runs two passes with Qwen2.5-Coder 7B. In a [12-patch test](https://github.com/0xaditya-sys/pascal.codes/actions/runs/50574611497), it detected five of six bugs and flagged one clean patch. Treat suggestions as advisory.

## 0.9.0 Preview 1

[Install and configure the PR reviewer](build/codenith/REVIEW.md). Opening, reopening, updating or marking a pull request ready triggers static checks and Qwen2.5-Coder on the runner. Review the changed-line evidence, severity and proposed corrections in Actions. The reviewer operates on GitHub independently of the desktop app.

On same-repository PRs a separate publisher can add inline suggestions and resolve verified fixes in outdated Codenith threads. It leaves human discussions open. Set CODENITH_REVIEW_COMMENTS to off for reports only. Forks and Dependabot use read-only reporting. See the guide for coverage and limits.

## 0.8.0

Open Account in your private Codenith Cloud dashboard to check deployment health, recover interrupted jobs, export account data or restore saved workspaces as separate copies. Deleting a Codenith Cloud account is permanent. Export first. [Recovery and support guide](codenith-cloud/README.md#deployment-health-and-recovery).

## 0.8.0 Preview 6

[Website and setup guide](https://codenith.aditya-shank-1160.chatgpt.site) · [Gateway configuration](codenith-cloud/README.md#preview-6-model-gateway)

In Agent, configure a model and key for each desired provider. Selecting one pins it. **Auto Routing** lets you choose which connected providers may receive prompts and project context for this window. Short requests prefer Gemini, large requests prefer Anthropic, with OpenAI next when available. Each temporary failure before a response can try the next allowed model. Authentication errors and partial streams stop the request. Check the Auto step for the model used. Local Tools and Ollama stay outside Auto.

**Fast Tab Model** sets a separate model ID for the selected provider in this workspace. Choose a fast JSON-capable model. Clear the name to restore standard inline edits. Re-enable automatic suggestions after changing models. Fast requests include up to 1,800 preceding and 500 following characters, request up to 192 output tokens and time out after 4.5 seconds. Latency depends on the model and network. Tab uses the selected provider even in Auto.

Set **Cloud Budget** rates separately for each desktop model before enabling a cap. To price a Tab model, temporarily select that ID in the provider menu and set its rates. An unpriced model is blocked when the cap is active. Failed or interrupted requests can retain a conservative reservation. Hosted review costs are accounted separately.

## 0.8.0 Preview 5

Choose **Thread Sync** in desktop Agent or the Command Palette in a trusted project. Select **Sync this thread** or **Resume a cloud thread**, confirm your private Codenith Cloud address and click **Pair desktop** in the signed-in tab. Allow this Site to connect to the local device if your browser asks. Keep that tab open while using sync. Use **Thread sync** in another browser signed into the same account to update a plan or draft, compare proposals, request changes and approve a specific diff.

After pairing, completed turns, plans, prompt drafts and reviewable files sync automatically. A changing desktop thread or active operation pauses transfers. The desktop checks again roughly every six seconds. The web dashboard shows updates in its notification history. The session ends on disconnect, a thread switch or after eight hours. Restart pairing to reconnect. A browser on another device can edit stored checkpoints but only the paired local tab connects to desktop.

A web approval records a review decision. It grants no filesystem or tool access. Inspect each proposal locally before applying. A changed file requires another review. Resolve simultaneous edits by preserving both threads, choosing a revision or merging the drafts. Checkpoints can be downloaded or restored. Review [capacity and privacy limits](codenith-cloud/README.md#thread-sync) before sharing sensitive projects. The offline ZIP still uses explicit JSON transfer.

## 0.8.0 Preview 4

Choose **Run Autonomous Cloud Agent** in desktop Agent or **Cloud agents** on the hosted dashboard. Both open the [Codenith Autonomous Agent workflow](https://github.com/0xaditya-sys/pascal.codes/actions/workflows/codenith-autonomous.yml). Maintainers can select **Run workflow** on main, choose files and describe a public task. The runner keeps working when you close the app. No local files or private hosted workspaces are transferred. Inputs, logs, checkpoints and screenshots can be public.

The agent runs Qwen2.5-Coder 7B on the runner. It plans changes, edits selected files and uses test failures to repair its proposal for up to five rounds and 90 minutes per attempt. It checks the Worker and runs database tests and Chromium scenarios in a disposable container. Download the checkpoint, screenshots and verified proposal from Actions. Cancel there to stop the job. Use **Re-run failed jobs** to recover from the latest saved round on the same commit.

Draft PRs are off by default. Approve one when starting a task to let the separate publisher create a new branch and one draft PR after the checks pass. Review changes yourself before merging. See [supported files, permissions and limits](codenith-cloud/README.md#autonomous-cloud-agent).

Short hosted jobs also have a Retry button. Each failed attempt can be retried on its original revision, up to three attempts total. Model retries require fresh confirmation.

## 0.8.0 Preview 3

Open **Codenith → Cloud Environments** from Agent or the command palette. Install GitHub CLI and OpenSSH, then use **Authorize GitHub CLI**. Access depends on the signed-in GitHub account and organization policy. GitHub bills Codespaces compute and storage beyond included allowances. Use trusted projects and stop machines when finished.

- **Clone Full Repository** checks out a public or authorized private repository under your home directory. **Create Environment** provisions a separate GitHub Codespace for a repository and branch. **Fetch Full History** expands a shallow checkout with all branches and tags.
- **Open Cloud Terminal** selects or resumes a Codespace over SSH. The container needs an SSH server. Files under /workspaces survive stops and restarts until GitHub removes the environment. Push important changes before its retention deadline.
- **Install Dependencies** offers npm, pnpm, modern Yarn and Python in a virtual environment. Node lifecycle scripts are disabled by default. Review dependency sources and any project scripts before enabling them yourself.
- **Set Codespaces Secret** asks for the name and repository. Enter the value only in the hidden GitHub CLI prompt. List or delete user secrets from the same menu. Restart affected environments after changes. Never enter secrets into prompts or source files.
- The private Cloud site has a task composer, archive, review list, light and dark themes and saved Codespaces shortcuts. The offline web download remains a separate, local desktop thread viewer and draft editor.

### Disposable Linux checks

[Run a Linux workspace check](https://github.com/0xaditya-sys/pascal.codes/actions/workflows/codenith-linux-workspace.yml) from Actions on a trusted branch. Select **syntax** to check the cloud Worker or **test** to run its SQLite and GitHub integration tests. The job archives the selected commit without local changes or Git credentials. It starts a disposable Node 24 container with no external network, host mounts or Docker socket. The process runs as an unprivileged user with one CPU, 1 GiB of memory, 128 processes and a three-minute limit. The snapshot is extracted into a temporary filesystem and removed with the container. Logs in this public repository can be public.

The disposable check is separate from interactive GitHub Codespaces. For a local Linux run with Docker, pull node:24-bookworm-slim and use `bash scripts/codenith-cloud-check.sh test` from a trusted checkout.

## 0.8.0 Preview 2

[Windows and offline web downloads](https://github.com/0xaditya-sys/pascal.codes/releases/tag/v0.8.0-preview.2) · [Cloud deployment and GitHub setup](codenith-cloud/README.md#github-and-accounts)

Use **Manage GitHub Account** in the desktop Agent or Command Palette to open Account in your own Codenith Cloud deployment. Connect GitHub, choose a workspace, select **GitHub → Browse repositories**, choose a branch and enter a file path. Review the draft before saving. You can disconnect a browser, disconnect all GitHub sessions or export saved workspaces. The offline Web ZIP remains a local thread companion.

## 0.8.0 Preview 1

[Preview downloads](https://github.com/0xaditya-sys/pascal.codes/releases/tag/v0.8.0-preview.1) · [Hosted workspace setup](codenith-cloud/README.md) · [Run a public AI review](https://github.com/0xaditya-sys/pascal.codes/actions/workflows/codenith-cloud-agent.yml)

Choose **Open Cloud Workspace** in the desktop Agent or Command Palette and enter your own trusted Codenith Cloud deployment URL. Sign in with ChatGPT in the browser. Create a project, import small text files, save, and run a task. Review and apply changes against the saved revision. The desktop remembers the address on this machine and never uploads your project automatically.

### Offline companion

The browser companion lets you read and draft a follow-up to a desktop conversation offline. Open [codenith-web/index.html](codenith-web/index.html) from a local checkout in a browser. The Windows desktop and browser companion are packaged separately in CI.

1. In the Preview 1 desktop app, open a completed Agent conversation and choose **Copy for Web**. Confirm only after reviewing your messages. Clipboard history can retain private text.
2. Paste into the browser companion and choose **Import thread**. The handoff includes up to six exchanges, capped at 16,000 characters per prompt and 12,000 per response. Messages may contain code. Attachments, credentials stored by the app, tool logs and edit records are excluded.
3. Draft a follow-up, choose **Copy prompt**, then paste it into the desktop Agent and review it before sending. **Save thread** stores a private JSON file with the messages and draft. **Open JSON file** restores it.

The page keeps threads in memory for this tab only. It makes no model requests. Cloud features are separate from this offline page.

## Codenith 0.7.0

[Download Windows x64](https://github.com/0xaditya-sys/pascal.codes/releases/download/v0.7.0/Codenith-0.7.0-windows-x64.zip) · [Release and checksums](https://github.com/0xaditya-sys/pascal.codes/releases/tag/v0.7.0)

The Windows portable build is unsigned and updates are manual. Extract the entire archive into a fresh application directory before opening Codenith.exe. Reopen a previous workspace to continue saved reviews.

### Remote SSH projects

1. Use a trusted POSIX server with Python 3 and a local OpenSSH client on PATH. Configure key authentication, custom ports and host aliases in your usual SSH configuration. Verify the host key independently and check that `ssh -o BatchMode=yes my-dev-box python3 --version` works first.
2. Choose **SSH Projects → Open SSH Project** in Agent, or run **Codenith: SSH Projects** from the Command Palette. Enter the host alias or `user@host` and an absolute project directory such as `/srv/app`. Confirm **Download and Open**. A new window opens a private local working copy in your home directory. Review it before granting workspace trust.
3. Edit locally or apply an agent proposal. Save. In that working copy, choose **SSH Projects → Review SSH File**, select one saved file and confirm **Compare**. Review the remote version on the left and your saved copy on the right. Use **Upload Reviewed File** and confirm the destination to write that file. Dismissing the prompt leaves the server unchanged.
4. If the server version changed, Codenith blocks the upload and offers its contents as a pending local proposal. Review carefully before replacing local changes. After saving identical copies, compare again to refresh the baseline. For a fresh snapshot, open another working copy. Keep any local changes you still need.

#### Continuous sync

In a trusted working copy, open **SSH Projects → Start Continuous Sync** to sync saved changes to linked text files in both directions. **Sync Including New Files** also uploads and downloads new eligible files. Choose it only when you trust both sides and have checked your ignore rules. Saved files can overwrite the other copy without another confirmation. Do not keep credentials in eligible files.

Codenith compares fingerprints immediately and schedules the next check 15 seconds after each pass. The green dot on SSH Projects shows that sync is running. Hover for the last transfer counts. Keep this window open. Sync stops on a project switch, loss of trust or a connection error. Start it again after reconnecting. Each pass handles up to eight uploads and twelve downloads.

Dirty files, conflicting changes and deletions are skipped. Deletions never propagate. Choose **Stop Continuous Sync** before manually reviewing conflicts. Check both copies after an interrupted transfer. Keep backups and use version control for important files.

#### Remote terminal

Choose **SSH Projects → Open Remote Terminal** and confirm the server and path. This opens an interactive OpenSSH terminal in the server project directory. The server needs to allow PTY allocation. Commands run under your remote account and can change real files. Type `exit` or kill the terminal to disconnect. Stopping sync leaves the terminal open. Ordinary terminals, checks, hooks, extensions and indexing stay local.

The file transport uses fixed Python operations over SSH with strict host checks. The project link and file fingerprints stay in the local profile. Your SSH client manages keys. The copy persists until manually removed.

Limits include 20,000 scanned entries, 2,000 eligible files, 256 KiB per file and 32 MiB of UTF-8 text. Remote ignore rules apply before downloading contents and again before upload. Hidden files including Git metadata, excluded paths, links and binary files are skipped. Uploads replace regular files owned by the SSH user or create new files. Use ordinary source files without special ownership or ACL requirements. Cloud models can receive working-copy context under the same settings as other local projects.

### Before Apply Hook

**Skills → Before Apply Hook** enables a check for this workspace folder on this machine. It starts off. In a trusted folder, select a command such as `node --test` and preload its listed Linux image in Docker. Save your edits. Each time you accept an Agent proposal, **Check and Apply** asks permission to test the selected changes to that file in an offline temporary copy. Other pending proposals are excluded.

Only a passing check allows the edit to proceed. Codenith checks the target again before applying it. Declining, stopping, missing Docker or a failing check leaves the proposal pending. The check can run project code inside the container. Choose **Off** to remove the hook. The hook covers desktop Agent approvals only. It does not run on ordinary saves or CLI reviews.

## Start coding

Open a local project and grant workspace trust if you know the code. Click **Model Settings** or the provider button in the composer.

- **Local Tools** works offline without a model. Try `Explore project`, `Find TODOs`, or `Find Button`. Attach files with **+** and ask for a literal replacement such as `replace "draft" with "ready"`.
- **Ollama** connects to a running local server on port 11434. Enter an installed model that supports JSON responses.
- **OpenAI**, **Anthropic Claude** and **Google Gemini** use separate keys from the workbench secret store. Select a provider, enter an available model ID and paste that provider's key. The suggested ID is editable. Usage may incur charges. **Remove Provider Key** lets you delete one key. Removing the active key selects Local Tools.

### Compare models in 0.7.0 Preview 5

Open a trusted Git root with at least one commit. Select a connected model, attach any relevant tracked files and choose **Agent → Parallel → Compare Models**. Enter a question and select the second provider and model ID. Configure any cloud credentials and model rates in advance. Check both destinations before choosing **Start Comparison**.

Each model gets a separate read-only worker, a temporary worktree of eligible saved files, the question, any selected skill and the same attachment names. Workers do not share answers, parent history or MCP access. Both use the shared desktop cloud budget and each gets its own request allowance. Open a model name for the full thread. You can stop either worker separately.

For a same-provider comparison in the source CLI, run this command.

```sh
node scripts/codenith-ai.mjs --provider ollama --model qwen2.5-coder:1.5b --compare-model qwen2.5-coder:3b --json "Explain the main entry point"
```

Both models must be available. With a CLI budget, supply the higher input rate and the higher output rate across both models. The allowance is shared. If either request fails, the CLI reports both outcomes and exits with a failure status.

### Cloud Budget in 0.7.0 Preview 4

Choose a cloud model, then **Model Settings → Cloud Budget → Set Spending Limit**. Set a cumulative USD allowance and enter the highest applicable input and output prices per million tokens for the selected model. Repeat for each model. A zero limit blocks all cloud model requests. The budget starts disabled and applies across desktop windows sharing the same app data directory. Its balance persists across restarts. Changing the limit retains existing spend. **Reset Recorded Spend** starts a new accounting period.

Before chat, Tab, planning, or worker requests, Codenith reserves an estimated input allowance based on UTF-8 bytes plus message overhead and up to 2,048 output tokens. A request exceeding the available balance is blocked. Models without rates and requests with images are also blocked while the budget is on. Provider token counts replace the reservation when available. Missing counts, failures and interrupted streams retain the reservation.

This is a local estimate. Prices, tokenization and provider fees can differ. It cannot guarantee your invoice or cover external services, MCP charges, Ollama or other API clients. Set provider-side limits separately if available. The ledger stores totals and model rates, without credentials or prompts.

For one CLI invocation, supply `--budget-usd`, `--input-rate` and `--output-rate`. The CLI has its own per-run allowance and reports `estimatedUSD` with `--json`. Rates use USD per million tokens.

### Executable plugins

Copy [text.codenith.json](examples/text.codenith.json) into a trusted project. Choose **Skills → Install Plugin from Project**, review the manifest, then select **Skills → Uppercase ASCII**. Enter text, confirm the run, and decide whether to attach the result to your next prompt. A model never starts a command. You can disable or remove the plugin in **Manage Skills and Plugins**.

Third-party authors can add a `commands` array to a plugin. Each entry has a unique `name` and `wasm`, a base64-encoded WebAssembly module up to 24,000 encoded characters. See the [module source](examples/uppercase.wat). A command imports only `env.memory`, one fixed 64 KiB page. Export `run(length: i32) -> i32`. Read the input bytes at offset zero and write the output at offset zero, returning its byte length. Input and output must be UTF-8, at most 4,000 bytes each. Each invocation gets a fresh worker with a two-second deadline. No filesystem, network, WASI, native host calls, table, or start section is provided. Install code only from sources you trust.

### Model request limits in 0.7.0 Preview 4

Choose **Model Settings → Model Request Limit** to set a workspace allowance of 1–12 chat requests per task. The default is 12. Each dispatched request counts, including a redirected attempt. The thread shows the count and keeps it on reopen. Proposals remain reviewable when the allowance runs out. The agent skips tool calls that would require another model request after reaching the limit.

Each parallel worker has its own allowance. Automatic delegation can use one additional request to plan the batch. The confirmation shows the maximum before any work begins. Tab completions and embedding requests are separate. Request counts do not measure tokens or guarantee a spending limit.

For a compiled source checkout, try `node scripts/codenith-ai.mjs --max-calls 3 --json "Find TODOs"`. The read-only CLI reports `usage.used` and `usage.limit`. Local Tools needs zero chat requests.

### MCP tools in 0.7.0 Preview 3

In a trusted local folder, open **Agent → MCP**. Choose **Add MCP Server** to configure a server or **Manage MCP Servers** to start one you trust. Reopen **MCP** to see tools on connected servers. Select a tool and enter its JSON arguments. Use `{}` for a tool with no inputs.

Check the server, tool and arguments before choosing **Run Tool**. Tools run with the server’s permissions and can affect external systems. Cancel requests with the stop button. Cancellation cannot reverse earlier effects. Review up to 4,000 characters of text, then choose **Attach Result** to add that text to the composer. Remove the chip to discard it. Sending the next prompt may share it with your selected model within the context budget. Binary blocks are skipped. Automatic selection is off by default.

Choose **MCP → Enable Automatic Selection** to let the main Agent request tools during a conversation. The green dot indicates that the selected model may receive up to 20 connected tool names, descriptions and schemas (schemas up to 4,000 characters). The agent can select tools, propose JSON arguments and use approved results to choose its next step. Confirm **Run Tool**, then inspect the returned text before choosing **Share Result**. A declined request stops further MCP calls for that turn. Each turn has a limit of three calls. Switching models resets the setting. Automatic calls are unavailable in Ask, Plan, Debug, inline edits, delegated workers and repair reruns.

### Skills and plugins

Select a connected model, open **Skills**, then choose a built-in workflow or **Create Skill**. The chip applies to your next prompt or batch of workers. Remove the chip to clear it. Worker prompts get the skill instructions without the parent transcript or MCP permissions. Skill instructions guide model behavior. Use a read-only mode to enforce restrictions on edits.

For an example, copy [quality.codenith.json](examples/quality.codenith.json) into the project and choose **Skills → Install Plugin from Project**. Review the plugin and reopen **Skills** to choose a workflow. **Manage Skills and Plugins** lets you disable, enable or uninstall a bundle. The app keeps a local snapshot for that project. Reinstall to pick up file changes.

Plugins are JSON manifests named `*.codenith.json` up to 32,000 characters long. A plugin has a name and 1–12 skills or executable commands with distinct names. Skills accept up to 4,000 characters of instructions each. The optional `tools` list restricts automatic selection to exact `server/tool` labels. An empty list disables automatic selection for the skill. Omitting the field leaves the available catalog unchanged. Check the source and arguments in each approval dialog, especially when server labels overlap.

### Parallel agents in 0.7.0 Preview 2

Open a trusted local Git repository at its root, with Git installed and at least one commit. In **Agent**, attach any relevant tracked files with **@**, then open **Parallel**. Enter one to three tasks and choose **Research** for read-only answers or **Implement** for proposed edits. With Local Tools, try `Find TODOs` alongside `replace "draft" with "ready"` on an attached file.

**Auto Delegate** takes a single goal and starts up to three workers after one confirmation. Select **Research only** to prevent proposals across the batch. With a connected model, the planner receives the goal and attached file names. Each worker can read eligible project files. With Local Tools, separate offline commands using new lines or semicolons. The parent thread collects excerpts and proposed file names. Stop the parent to cancel unfinished work or stop one worker independently. Planning and worker calls can each incur model charges.

Choose **Start Agents** and confirm the folder, model and shared attachments. Each task runs in a separate thread and may incur its own model charges. You can stop one task while the others continue. Open a thread to review its result. **Attach Result to Parent Thread** places the conversation excerpt in the parent composer for your next message. Review edits individually. Nothing merges automatically, and a stale proposal is blocked if the file has since changed.

Each task uses a temporary detached Git worktree with saved copies of eligible text files tracked at HEAD, including saved changes. Untracked files, unsaved edits, the parent transcript and other context chips stay out. The preview supports up to 2,000 eligible files and 32 MiB per task. Worktrees share Git metadata and do not provide a security sandbox.

### Switching models in 0.7.0 Preview 1

Select a provider from the composer between requests. The thread stays open. Your next request sends recent conversation and relevant project context to the newly selected provider. Start a new thread if you want to keep the previous conversation separate. Codenith remembers the last model ID per provider and disables automatic Tab suggestions when you switch. There is no automatic fallback to another provider. Chat, edits and Tab use the selected provider.

Claude and Gemini use the providers’ Chat Completions compatibility endpoints. Model support for streaming, structured responses and images varies. Test with a small, non-sensitive project first.

### CLI from a source build

Once the desktop sources are compiled into `out`, run these commands in the checkout. The CLI uses Local Tools by default and shares the desktop project filters. Questions and plans are read-only. Pipe a question through `--stdin` or add context with `--attach PATH`. The CLI cannot execute checks or access keys saved by the desktop app.

```sh
node scripts/codenith-ai.mjs --root ./my-project --json "Find TODOs"
node scripts/codenith-ai.mjs --root ./my-project --provider ollama --model qwen2.5-coder:7b --plan "Plan the refactor"
```

#### Parallel tasks and conflict resolution in 0.7.0 Preview 5

Use a trusted Git project with a commit. The following example assumes a tracked `app.js` containing `draft`. Keep the new review file private and outside your project. It contains prompts, answers and full file contents. Each agent uses its own temporary worktree and request limit. All agents share the invocation's optional dollar allowance.

```sh
node scripts/codenith-ai.mjs --root ../project --attach app.js --agent 'replace "draft" with "ready"' --agent 'replace "draft" with "final"' --progress --json --save-review review.json
node scripts/codenith-ai.mjs --root ../project --review review.json --select 1 --file app.js
node scripts/codenith-ai.mjs --root ../project --review review.json --select 1 --file app.js --apply APPROVAL
```

Inspect the full current and proposed text first. Substitute the returned `approval` digest to write that one file. Save editor buffers beforehand. The CLI can only see disk changes. Repeating the second command with `--select 2` after applying the first reports overlapping edits and exits with status 2. Choose `--resolve current` or `--resolve proposed` for all overlaps in that file, review the new result and repeat the same flags with its approval. Independent changes are preserved. Changed content invalidates a previous approval. Failed tasks exit with status 1 and successful siblings remain available.

Repeat `--agent` up to three times. Use `--progress` for JSON events on stderr and `--controls` to send `stop 2` on stdin to cancel just the second task. Ctrl+C stops the batch.

In desktop Agent mode, save local changes, then use **Resolve** on a stale proposal. Choose **Keep Current** or **Use Proposal** per overlapping region. Large rewrites and competing new files can require a whole-file choice. Check the merged diff before applying. Keeping the entire current file dismisses the proposal. This workflow resolves agent edits and leaves Git branch merges to source control.

For cloud requests, provide the correct environment variable to the CLI process. The identifiers are `openai` with `OPENAI_API_KEY`, `gemini` with `GEMINI_API_KEY`, and `anthropic` with `ANTHROPIC_API_KEY`. Select the provider and model explicitly. Avoid placing secrets in command arguments.

### Review a change

1. Start a project thread. Type `@` to find and attach up to eight project files. **Ask** answers questions and **Plan** outlines work. Both are read-only. Switch to **Agent** for proposed changes.
2. Click a proposed file to review its diff in Editor. Accept or reject each file separately. Save any accepted edits or let auto-save finish. Codenith creates new files on approval.
3. Use the terminal button in the composer or enter `/test` to choose a check. Try `/test node --test` in a project with Node tests. The confirmation shows the command and folder. Only approve scripts you trust. They run as your user and can modify files or use the network. You can stop a run, and each check times out after two minutes.
4. Inspect the last 8,000 characters of output locally. After a failure, **Diagnose** asks permission to share this output with your configured model. Check for sensitive data first. Review any proposed fix, save and choose **Run Again**. Each run needs separate approval.
5. To undo an accepted edit, use **Restore** on its file in the thread. Codenith checks the editor and disk for later changes. Restoring a newly created file removes it after confirmation. Save restored edits or let auto-save finish.

### Resume a session in 0.6.0 Preview 2

Reopen the same trusted workspace to resume the active thread, saved plan, mode and pending reviews. Hunk choices survive a reload. Interrupted requests stay stopped. Reattach context and start a new request to continue. Check output, streaming drafts, unsaved plan revisions and command approvals expire on reload.

Codenith compares recovered changes with the file and open editor. If the file changed, review the original diff and keep your newer work. Use **Recheck Files** after resolving the difference, or reject a stale proposal. A newly excluded file cannot be reviewed or changed. Restoring an accepted edit still needs confirmation.

Checkpoints are stored in local, machine-scoped workspace storage. Pending changes take priority within a 4 MiB budget for file contents. Older checkpoints can expire. Keep important work in version control. Earlier versions saved text only, so their expired edits cannot be recovered.

### Isolated checks and repair in 0.6.0 Preview 3

Run `/isolate node --test` or choose **Run Isolated** in the checks menu. Review the project, image, command and pending files before granting one run. Each isolated run copies eligible UTF-8 project files and selected proposals into a disposable Linux container with networking disabled. The project folder is never mounted. Checks have two minutes, one CPU, 768 MiB of RAM and a limit of 128 processes. The copy is limited to 2,000 files and 32 MiB in total. The normal project exclusions and 256 KiB file limit apply. A passing result describes that snapshot only.

Install a local Docker engine with Linux containers. Preload the image for the tool you use. Node uses `node:22-bookworm-slim`, Go uses `golang:1-bookworm`, Rust uses `rust:1-bookworm`, and Python uses a locally prepared `codenith-pytest:3.12` image with pytest installed. Provide required dependencies in your local image. Codenith does not install them or fall back to host execution. The separate `/test` command still runs on your computer with approval.

After a failed test or lint check, choose **Repair and Test** in Agent with a configured model. Inspect the output before sharing it. Codenith asks for a minimal repair and offers to rerun the same command against the proposed changes in Docker. Review the diff before accepting. Run the check again after saving, then choose **Review Git Changes** to open Source Control. Committing remains a manual step.

### Inspect a local web app

Open a localhost or 127.0.0.1 page in Preview and click **Inspect**. The inspector opens a separate, temporary 1024 × 720 browser session for that origin. It permits same-origin requests and blocks popups and downloads. Navigation, sessions that require external resources and authenticated flows may behave differently from the live iframe.

- Use **Click** to activate an element in the local app. This can cause real changes on your local server. Choose **Capture** to refresh the screenshot after asynchronous work.
- Use **Select** to mark an element, inspect its text and selector, and try a temporary text color. Add a note and click **Add to Prompt**. Review the text before sending. The screenshot and console log stay in the inspector.
- Review and save any source changes through the normal file review. Reload Preview and repeat the action to verify the fix. Reopen Inspect after two idle minutes.

### Editor and preview

To see an app next to its conversation, run your development server in the terminal and enter its localhost or 127.0.0.1 URL in Preview. Servers can block framing.

In **Editor**, use the code area, explorer, terminal, source control and debugger alongside the Codenith AI panel. Click the active file chip to attach a file or selection. To change only a selected range, save the file, highlight up to 8,000 characters and use the edit shortcut below. Check the proposed diff before accepting. Click **Tab** in the panel footer to opt into automatic inline suggestions for that model and workspace. Click it again to turn them off. Accept a visible suggestion with Tab.

| Action | macOS | Windows and Linux |
| --- | --- | --- |
| Switch modes | ⌘ ⌥ A | Ctrl+Alt+A |
| Ask about selected code | ⌘ L | Ctrl+L |
| Edit selected code | ⌘ ⌥ K | Ctrl+Alt+K |
| Request an inline suggestion | ⌥ `\` | Alt+`\` |

## Privacy and scope

The provider receives prompts, recent conversation, project paths, selected text and the content requested by the agent. This can include files outside the attachments. Inline requests include nearby code. Hidden paths, symlinks, common credential filenames and generated directories are filtered. Codenith respects nested `.gitignore`, `.cursorignore` and `.codenithignore` files for scans, file access, Tab and edit checks. An exception in one file type cannot override an exclusion in another. These filters cannot detect every secret or prevent project scripts from printing sensitive data. They do not erase earlier conversations. Only use a provider you trust with the selected workspace.

Model requests can include up to 6,000 characters of an eligible root `AGENTS.md`, 4,000 characters per attachment and 8,000 characters of selected code. The agent can read more in chunks. Local Tools operates without model requests.

The agent handles local UTF-8 text files up to 256 KiB. It indexes at most 900 paths, searches up to 8 MiB per query and uses up to 12 model calls per task. It cannot run shell commands or tests autonomously. Review proposed changes before applying them. The last 40 thread summaries with up to 14 turns each are stored locally per workspace and may contain code. In 0.6.0 Preview 2, that local history can also contain full file snapshots. Delete a thread to remove it and its checkpoints from the saved history.

## Develop the desktop app

Use the Node version in `.nvmrc` and install the [Code - OSS native build prerequisites](https://github.com/microsoft/vscode/wiki/How-to-Contribute#prerequisites) for your platform.

```sh
git clone https://github.com/0xaditya-sys/pascal.codes.git
cd pascal.codes
npm ci
npm run watch
```

Once the core and built-in extension builds show zero errors, launch from a second terminal with `./scripts/code.sh` on macOS and Linux or `scripts\code.bat` on Windows. Run the focused tests with `node --test test/codenith/*.test.cjs`.

Native packaging tasks run on a matching host. Use `npm run gulp vscode-win32-x64`, `npm run gulp vscode-darwin-arm64`, `npm run gulp vscode-darwin-x64`, or `npm run gulp vscode-linux-x64`. The output folder is a sibling named `VSCode-<platform>-<architecture>`. Signing and notarization are separate release steps.

When staging the Windows preview with prebuilt VSCodium modules, run `node build/codenith/prepare-policy-watcher.cjs "<staged Codenith folder>/resources/app"` before signing or archiving. The bundled watcher takes an extra vendor argument. The adapter keeps the same policy registry path as the standard dependency and leaves native Code - OSS builds unchanged. Test the extracted ZIP on Windows by launching `Codenith.exe` and checking for a responsive window and a renderer log. A successful CLI version check alone misses early desktop startup failures.

The desktop contribution in [the workbench](src/vs/workbench/contrib/codenith/electron-browser) owns the two surfaces and shared session. The [Electron main process](src/vs/platform/codenith/electron-main) handles project reads, model calls, approved checks and cancellation. Only the workbench applies approved changes through native, undoable editor operations.

---

The original upstream README follows.

# Visual Studio Code - Open Source ("Code - OSS")
[![Feature Requests](https://img.shields.io/github/issues/microsoft/vscode/feature-request.svg)](https://github.com/microsoft/vscode/issues?q=is%3Aopen+is%3Aissue+label%3Afeature-request+sort%3Areactions-%2B1-desc)
[![Bugs](https://img.shields.io/github/issues/microsoft/vscode/bug.svg)](https://github.com/microsoft/vscode/issues?utf8=✓&q=is%3Aissue+is%3Aopen+label%3Abug)
[![Gitter](https://img.shields.io/badge/chat-on%20gitter-yellow.svg)](https://gitter.im/Microsoft/vscode)

## The Repository

This repository ("`Code - OSS`") is where we (Microsoft) develop the [Visual Studio Code](https://code.visualstudio.com) product together with the community. Not only do we work on code and issues here, we also publish our [roadmap](https://github.com/microsoft/vscode/wiki/Roadmap), [monthly iteration plans](https://github.com/microsoft/vscode/wiki/Iteration-Plans), and our [endgame plans](https://github.com/microsoft/vscode/wiki/Running-the-Endgame). This source code is available to everyone under the standard [MIT license](https://github.com/microsoft/vscode/blob/main/LICENSE.txt).

## Visual Studio Code

<p align="center">
  <img alt="VS Code in action" src="https://user-images.githubusercontent.com/35271042/118224532-3842c400-b438-11eb-923d-a5f66fa6785a.png">
</p>

[Visual Studio Code](https://code.visualstudio.com) is a distribution of the `Code - OSS` repository with Microsoft-specific customizations released under a traditional [Microsoft product license](https://code.visualstudio.com/License/).

[Visual Studio Code](https://code.visualstudio.com) combines the simplicity of a code editor with what developers need for their core edit-build-debug cycle. It provides comprehensive code editing, navigation, and understanding support along with lightweight debugging, a rich extensibility model, and lightweight integration with existing tools.

Visual Studio Code is updated monthly with new features and bug fixes. You can download it for Windows, macOS, and Linux on [Visual Studio Code's website](https://code.visualstudio.com/Download). To get the latest releases every day, install the [Insiders build](https://code.visualstudio.com/insiders).

## Contributing

There are many ways in which you can participate in this project, for example:

* [Submit bugs and feature requests](https://github.com/microsoft/vscode/issues), and help us verify as they are checked in
* Review [source code changes](https://github.com/microsoft/vscode/pulls)
* Review the [documentation](https://github.com/microsoft/vscode-docs) and make pull requests for anything from typos to additional and new content

If you are interested in fixing issues and contributing directly to the code base,
please see the document [How to Contribute](https://github.com/microsoft/vscode/wiki/How-to-Contribute), which covers the following:

* [How to build and run from source](https://github.com/microsoft/vscode/wiki/How-to-Contribute)
* [The development workflow, including debugging and running tests](https://github.com/microsoft/vscode/wiki/How-to-Contribute#debugging)
* [Coding guidelines](https://github.com/microsoft/vscode/wiki/Coding-Guidelines)
* [Submitting pull requests](https://github.com/microsoft/vscode/wiki/How-to-Contribute#pull-requests)
* [Finding an issue to work on](https://github.com/microsoft/vscode/wiki/How-to-Contribute#where-to-contribute)
* [Contributing to translations](https://aka.ms/vscodeloc)

## Feedback

* Ask a question on [Stack Overflow](https://stackoverflow.com/questions/tagged/vscode)
* [Request a new feature](CONTRIBUTING.md)
* Upvote [popular feature requests](https://github.com/microsoft/vscode/issues?q=is%3Aopen+is%3Aissue+label%3Afeature-request+sort%3Areactions-%2B1-desc)
* [File an issue](https://github.com/microsoft/vscode/issues)
* Connect with the extension author community on [GitHub Discussions](https://github.com/microsoft/vscode-discussions/discussions) or [Slack](https://aka.ms/vscode-dev-community)
* Follow [@code](https://x.com/code) and let us know what you think!

See our [wiki](https://github.com/microsoft/vscode/wiki/Feedback-Channels) for a description of each of these channels and information on some other available community-driven channels.

## Related Projects

Many of the core components and extensions to VS Code live in their own repositories on GitHub. For example, the [node debug adapter](https://github.com/microsoft/vscode-node-debug) and the [mono debug adapter](https://github.com/microsoft/vscode-mono-debug) repositories are separate from each other. For a complete list, please visit the [Related Projects](https://github.com/microsoft/vscode/wiki/Related-Projects) page on our [wiki](https://github.com/microsoft/vscode/wiki).

## Bundled Extensions

VS Code includes a set of built-in extensions located in the [extensions](extensions) folder, including grammars and snippets for many languages. Extensions that provide rich language support (inline suggestions, Go to Definition) for a language have the suffix `language-features`. For example, the `json` extension provides coloring for `JSON` and the `json-language-features` extension provides rich language support for `JSON`.

## Development Container

This repository includes a Visual Studio Code Dev Containers / GitHub Codespaces development container.

* For [Dev Containers](https://aka.ms/vscode-remote/download/containers), use the **Dev Containers: Clone Repository in Container Volume...** command which creates a Docker volume for better disk I/O on macOS and Windows.
  * If you already have VS Code and Docker installed, you can also click [here](https://vscode.dev/redirect?url=vscode://ms-vscode-remote.remote-containers/cloneInVolume?url=https://github.com/microsoft/vscode) to get started. This will cause VS Code to automatically install the Dev Containers extension if needed, clone the source code into a container volume, and spin up a dev container for use.

* For Codespaces, install the [GitHub Codespaces](https://marketplace.visualstudio.com/items?itemName=GitHub.codespaces) extension in VS Code, and use the **Codespaces: Create New Codespace** command.

Docker / the Codespace should have at least **4 Cores and 6 GB of RAM (8 GB recommended)** to run a full build. See the [development container README](.devcontainer/README.md) for more information.

## Code of Conduct

This project has adopted the [Microsoft Open Source Code of Conduct](https://opensource.microsoft.com/codeofconduct/). For more information see the [Code of Conduct FAQ](https://opensource.microsoft.com/codeofconduct/faq/) or contact [opencode@microsoft.com](mailto:opencode@microsoft.com) with any additional questions or comments.

## License

Copyright (c) Microsoft Corporation. All rights reserved.

Licensed under the [MIT](LICENSE.txt) license.
