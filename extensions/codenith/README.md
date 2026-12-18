# Codenith Agent

Use **Codenith** in the Command Palette to start a thread, configure an AI provider, or switch between Agent and Editor. The built-in version occupies the window below the title bar. The VSIX runs inside an editor tab in desktop VS Code 1.108 or newer.

## Try it locally

1. Open a trusted project folder. Use **New Thread** and select a folder if you have a multi-root workspace.
2. Start with **Local Tools**. Try `Explore project`, `Find TODOs` or `Find Button`. Attach files with **+** and use `replace "before" with "after"` to propose a literal replacement in those files. Local Tools uses offline commands and has no language model.
3. For AI coding, choose **Model Settings**. Pick **Ollama** with an installed JSON-capable model served on port 11434, or **OpenAI** with your own model ID and API key.
4. Select **Plan** for read-only investigation. **Agent** can propose new files and changes. Click a proposed filename to open the native diff. Switch back to Agent and use the check or cross to accept or reject each file. Existing files use editor edits, so save them normally. Accepting a new file creates it on disk.
5. For side-by-side review, start your development server in the editor terminal, open **Toggle Preview**, enter its local URL and press Enter. Only localhost and 127.0.0.1 are supported. Some sites disallow embedding. Back and forward navigate addresses entered in the preview bar.

| Action | macOS | Windows and Linux |
| --- | --- | --- |
| Switch between Agent and Editor | ⌘ ⌥ A | Ctrl+Alt+A |
| Send code selection to a new thread | ⌘ ⌥ K | Ctrl+Alt+K |
| Request an inline suggestion | ⌥ `\` | Alt+`\` |

Use Tab to accept an inline suggestion. The selection command attaches context for your next message. To disable automatic opening in the fork, turn off `codenith.openOnStartup`.

## Data and limits

- The agent can list, search and read eligible files in the selected local folder. It can propose text changes for review. It cannot run commands, install dependencies, or run tests on its own.
- OpenAI requests can include your prompts, recent conversation, file names, selection, and code read by tools, including files beyond your attachments. Inline suggestions include nearby text. API usage can incur charges. Remove a saved key with **Model Settings → Remove OpenAI Key**. The key is stored with the editor's SecretStorage API.
- Hidden paths, common credentials, symlinks and generated folders are excluded. This filter cannot identify every secret. Work in a project you are comfortable sharing with the selected provider. The agent does not interpret project-specific ignore rules.
- A task indexes up to 900 paths, scans up to 8 MiB per search, and uses at most 12 model calls. Source files must be UTF-8 text up to 256 KiB. Large diffs use approximate counts.
- The last 40 thread summaries are stored locally per workspace with up to 14 recent turns per thread. These may include code. Pending file proposals are held in memory and expire when the window reloads. Use the delete button on a thread to remove it from the saved history.

## Development

From the repository root, run `npm ci` with the Node version in `.nvmrc` and the native toolchain for Code - OSS. Run `npm run watch`, then wait for both builds to finish without errors. Use `./scripts/code.sh` on macOS or Linux, or `scripts\code.bat` on Windows.

Run the unit tests with `node --test extensions/codenith/test/agent.test.cjs`. The extension host test opens a temporary text editor and verifies that a switch to Agent and back preserves its selection.

```sh
./scripts/code.sh --extensionDevelopmentPath="$PWD/extensions/codenith" \
  --extensionTestsPath="$PWD/extensions/codenith/test/workbench.cjs" \
  --user-data-dir="$(mktemp -d)" --extensions-dir="$(mktemp -d)"
```

For an optional standalone VSIX, run `../../build/node_modules/.bin/vsce package --no-dependencies` in this directory after the watch build.
