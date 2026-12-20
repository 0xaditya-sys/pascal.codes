# Codenith PR review · 0.9.0 Preview 2

Use the reviewer in GitHub Actions without installing the desktop app.

1. Extract the ZIP into a temporary directory. Review the files, including the hidden .github directory. Copy them to the same relative paths in your repository. Keep any existing files you need.
2. Commit the workflow and scripts to the branch that will receive pull requests. The workflow checks out the base revision. It becomes available to subsequent PRs against that revision.
3. Enable Actions. Open a non-draft PR or push another commit. Under Actions, open **Codenith PR review** for annotations, model coverage and the JSON report. A report expires after seven days.
4. On same-repository PRs the publisher requests pull request write access to post a comment review and resolve matching threads. Set the repository variable CODENITH_REVIEW_COMMENTS to off for reports only. Fork and Dependabot PRs always receive reports only. First-time contributors may need workflow approval.

## What runs

The reader fetches patches from GitHub with a read-only token. It never runs proposed code. Five static checks cover merge markers, debugger statements, focused tests and two JavaScript comparison mistakes. A disposable Ollama container runs Qwen2.5-Coder 7B on the runner. Code is passed to its loopback endpoint. No paid model key is required. The model download needs network access, available disk and runner minutes.

The first pass reasons about concrete inputs and boundary cases. The second checks that evidence and generates structured findings. The reviewer strips a matching numbered diff prefix, preserves indentation and rejects suggestions pointing at a different line.

In a [12-patch comparison](https://github.com/0xaditya-sys/pascal.codes/actions/runs/50574611497) using those prompts, 7B caught five of six seeded bugs and flagged one of six clean patches. 3B caught none and raised no false alarms. These small TypeScript examples measure line detection, not general code quality or fix correctness. The larger model takes more time and memory. To reproduce with each model installed in Ollama, run `node build/codenith/review-benchmark.cjs 7b` or substitute `3b`.

Model analysis covers up to six batches of 4,800 bytes of source rows. It prioritizes complete patches in GitHub order and skips unsupported files. The report identifies paths with full model coverage. Annotations show at most 40 findings. Inline reviews contain at most eight. A clean result cannot establish that a PR is correct.

The publisher checks the head, base and changed lines again. It will never push fixes, approve a PR or merge it. Treat the proposed replacements as untrusted suggestions. Review them and run your own tests. A failed or malformed model response allows static checks to continue and blocks automatic resolution.

## Resolution

A later push can resolve an outdated Codenith bot thread when GitHub permits it, no one replied, the line is gone and the suggested replacement is present in the reviewed diff. Removed files and cleared debugger findings have dedicated rules. Repeated findings, missing coverage, manual conversations and uncertain fixes stay open. The job checks the thread and revision immediately before resolving. GitHub can still receive a concurrent reply between the last check and mutation.

## Verification

With Node.js 24 installed, run `node --test test/codenith/prReview.test.cjs test/codenith/modelReview.test.cjs`. These tests use simulated model and GitHub responses. The release build also calls a live local model. No test posts to an actual pull request.
