# Examples

Self-contained, runnable examples for `createos-sandbox-sdk`. Each subdirectory is
one example you run with `bun`.

## Running

Install dependencies once from this directory:

```sh
bun install
```

Every example needs a reachable `createos-sandbox` control plane (`CREATEOS_SANDBOX_BASE_URL`) and
an API key (`CREATEOS_SANDBOX_API_KEY`); some need extra provider keys. Each example ships a
`.env.example` listing what it needs. Create a `.env` that `bun` will load
(it reads `.env` from the directory you run the command in), then run it:

```sh
cp 01-hello-world/.env.example .env   # fill in the values
bun 01-hello-world/index.ts
```

## Catalog

<!-- BEGIN GENERATED: examples (do not edit; run `bun run docs:gen`) -->
| # | Example | What it shows | Key SDK primitives | Setup |
| --- | --- | --- | --- | --- |
| 01 | [01-hello-world](01-hello-world/) | Smoke test: create a time-limited sandbox, run one buffered command, destroy it. | createSandbox, runCommand, destroy | — |
| 02 | [02-code-interpreter](02-code-interpreter/) | Upload a Python script, run it, capture stdout/stderr. Includes a streaming variant. | createSandbox, files.upload, runCommand, streamCommand, destroy | — |
| 03 | [03-dev-server-preview-url](03-dev-server-preview-url/) | Bind an HTTP server and reach it via a per-sandbox ingress preview URL. | createSandbox, runCommand, waitForPortReady, previewUrl, destroy | — |
| 04 | [04-ai-code-agent](04-ai-code-agent/) | Use a sandbox as the code-execution environment for a Claude agent. | createSandbox, files.upload, runCommand, destroy | — |
| 05 | [05-filesystem-snapshots](05-filesystem-snapshots/) | Snapshot/branch a sandbox: pause, fork, resume the clone. | files.upload, runCommand, pause, fork, resume, waitUntilPaused, destroy | — |
| 06 | [06-openai-agents-fc-tools](06-openai-agents-fc-tools/) | Expose sandbox operations as tools to the OpenAI Agents SDK. | createSandbox, files.upload, runCommand, destroy | — |
| 07 | [07-docker-custom-template](07-docker-custom-template/) | Build a custom rootfs template from a Dockerfile, then run containers inside the VM. | templates.create, templates.get, templates.delete, createSandbox, runCommand, destroy | — |
| 08 | [08-dev-server-git-preview](08-dev-server-git-preview/) | Clone a repo, start a dev server, expose it via a live ingress URL. | createSandbox, runCommand, waitForPortReady, previewUrl, destroy | — |
| 09 | [09-mcp-claude-code](09-mcp-claude-code/) | Run the Claude Code CLI inside a sandbox. | createSandbox, runCommand, streamCommand, destroy | — |
| 10 | [10-mcp-browserbase](10-mcp-browserbase/) | Run the Browserbase MCP server in a sandbox, driven by Claude. | createSandbox, runCommand, waitForPortReady, previewUrl, destroy | extra |
| 11 | [11-tigerfs-postgres-filesystem](11-tigerfs-postgres-filesystem/) | Run PostgreSQL on a TigerFS filesystem layer in one VM. | createSandbox, files.upload, runCommand, destroy | — |
| 12 | [12-radicle-multi-agent](12-radicle-multi-agent/) | Three networked sandboxes running a Radicle p2p git mesh with role-specialized agents. | createSandbox, runCommand, files.download, networks.create, networks.get, networks.delete, destroy | — |
| 13 | [13-llamaindex-rag](13-llamaindex-rag/) | Build a LlamaIndex vector index; persist it across pause/resume. | createSandbox, files.upload, files.download, runCommand, pause, resume, destroy | — |
| 14 | [14-jupyter-singleton](14-jupyter-singleton/) | Keep a persistent Python kernel over a socket; pause and fork two branches. | createSandbox, files.upload, runCommand, pause, fork, resume, destroy | — |
| 15 | [15-acp-hello-world](15-acp-hello-world/) | Run an Agent Client Protocol agent in a sandbox over JSON-RPC. | createSandbox, files.upload, runCommand, destroy | — |
| 16 | [16-firecrawl-scrape-analyze](16-firecrawl-scrape-analyze/) | Scrape pages with Firecrawl, have Claude write analysis code, run it, pull the chart. | createSandbox, files.upload, files.download, runCommand, destroy | — |
| 17 | [17-analyze-data-with-ai](17-analyze-data-with-ai/) | Upload a CSV, have Claude write the analysis from its schema, read back the chart. | createSandbox, files.upload, files.download, runCommand, destroy | — |
| 18 | [18-text-embeddings-server](18-text-embeddings-server/) | Serve a CPU embeddings model as a long-lived service over ingress. | createSandbox, files.upload, runCommand, waitForPortReady, previewUrl, destroy | — |
| 19 | [19-batch-inference-fanout](19-batch-inference-fanout/) | Shard a classification job across many sandboxes in parallel. | createSandbox, files.upload, runCommand, listSandboxes, destroy | — |
| 20 | [20-google-adk-agent](20-google-adk-agent/) | Drive a Google ADK agent whose tools run inside a VM. | createSandbox, runCommand, destroy | — |
| 21 | [21-astro-sandbox](21-astro-sandbox/) | Scaffold an Astro site, run `astro dev`, reach it via ingress. | createSandbox, files.upload, runCommand, waitForPortReady, previewUrl, destroy | — |
| 22 | [22-opencode-server](22-opencode-server/) | Run the OpenCode headless HTTP server over ingress. | createSandbox, files.upload, runCommand, waitForPortReady, previewUrl, destroy | — |
| 25 | [25-prometheus-pushgateway](25-prometheus-pushgateway/) | Run a Prometheus Pushgateway, push a metric, scrape it via ingress. | createSandbox, runCommand, waitForPortReady, previewUrl, destroy | — |
| 26 | [26-s3-bucket-mount](26-s3-bucket-mount/) | Query a public S3 bucket via DuckDB httpfs inside a sandbox. | createSandbox, files.upload, files.download, runCommand, destroy | — |
| 27 | [27-fastapi-app](27-fastapi-app/) | Serve a FastAPI app over ingress and verify its routes. | createSandbox, files.upload, runCommand, waitForPortReady, previewUrl, destroy | — |
| 28 | [28-code-server-vscode](28-code-server-vscode/) | Run code-server (VS Code in the browser) over ingress. | createSandbox, runCommand, waitForPortReady, previewUrl, destroy | — |
| 29 | [29-playwright-headless-browser](29-playwright-headless-browser/) | Run Playwright + headless Chromium to scrape and extract the DOM. | createSandbox, files.upload, runCommand, destroy | — |
| 30 | [30-headless-chromium-devtools](30-headless-chromium-devtools/) | Run headless Chrome with the CDP port exposed via ingress. | createSandbox, files.upload, runCommand, waitForPortReady, previewUrl, destroy | — |
| 31 | [31-git-clone-lsp-typescript](31-git-clone-lsp-typescript/) | Clone a TS repo and drive typescript-language-server over stdio. | createSandbox, files.upload, runCommand, destroy | — |
| 32 | [32-langgraph-sandbox-orchestrator](32-langgraph-sandbox-orchestrator/) | Model sandbox operations as LangGraph nodes with an OpenAI LLM. | createSandbox, files.upload, runCommand, destroy | — |
| 33 | [33-codex-cli](33-codex-cli/) | Run the OpenAI Codex CLI in a sandbox to execute a task. | createSandbox, files.upload, files.download, runCommand, destroy | — |
| 34 | [34-openclaw-gateway](34-openclaw-gateway/) | Run the OpenClaw gateway over ingress and verify /v1/models. | createSandbox, runCommand, streamCommand, waitForPortReady, previewUrl, destroy | — |
| 35 | [35-aio-sandbox](35-aio-sandbox/) | All-in-one tour exercising every core primitive in one run. | createSandbox, files.upload, files.download, runCommand, streamCommand, waitForPortReady, previewUrl, destroy | — |
| 36 | [36-self-hosted-agent-worker](36-self-hosted-agent-worker/) | Back a Claude Managed Agent with one persistent sandbox for tool execution. | createSandbox, runCommand, files.download, destroy | extra |
| 37 | [37-self-hosted-sandbox-per-session](37-self-hosted-sandbox-per-session/) | Back a Claude Managed Agent with a fresh sandbox per session. | createSandbox, runCommand, files.download, destroy | extra |
| 38 | [38-s3-disk-ffmpeg-transcode](38-s3-disk-ffmpeg-transcode/) | Register an S3-backed disk, mount at boot, transcode with ffmpeg, detach, destroy. | disks.create, disks.get, disks.list, disks.delete, createSandbox, getSandbox, detachDisk, pause, runCommand, destroy | extra |
| 39 | [39-bandwidth-recharge](39-bandwidth-recharge/) | Read a sandbox's bandwidth quota and grow it after create with rechargeBandwidth (create no longer accepts bandwidth_quota_bytes). | createSandbox, getBandwidth, rechargeBandwidth, destroy | — |
| 40 | [40-idle-auto-pause](40-idle-auto-pause/) | Set an idle auto-pause timeout at create with auto_pause_after_seconds and change it live with setAutoPause(seconds | null) so an idle sandbox stops billing. | createSandbox, setAutoPause, destroy | — |
| 41 | [41-python-pdf-extractor](41-python-pdf-extractor/) | Upload a fillable PDF into a sandbox, pip-install PyMuPDF, extract every form-field name and value to JSON, and download the result — no external API required. | createSandbox, files.upload, runCommand, destroy | — |
| 42 | [42-doc-to-markdown](42-doc-to-markdown/) | Upload a local document (HTML, DOCX, PDF, …) into a createos-sandbox sandbox, convert it to Markdown with Microsoft MarkItDown (pip-installed inside the guest), and download the result. | createSandbox, files.upload, runCommand, files.download, destroy | — |
| 43 | [43-crawl4ai-crawler](43-crawl4ai-crawler/) | Install Crawl4AI and Playwright/Chromium inside a VM, crawl a public URL to Markdown, download the output to the host. | createSandbox, files.upload, runCommand, files.download, destroy | — |
| 44 | [44-claude-changelog-generator](44-claude-changelog-generator/) | Clone a public git repo inside a sandbox, run the commit log through the Claude Messages API, and download the generated CHANGELOG.md. | createSandbox, sh, runCommand, files.upload, files.download, destroy | extra |
| 45 | [45-claude-github-wiki](45-claude-github-wiki/) | Clone a public GitHub repo into a sandbox and run a Claude tool-use agent that reads the file tree to answer questions about the codebase. | createSandbox, runCommand, destroy | — |
| 46 | [46-mastra-agent](46-mastra-agent/) | Install the Mastra TypeScript agent framework inside a createos-sandbox VM, upload an agent script, run it against an OpenAI-compatible provider, and capture the response. | createSandbox, sh, files.upload, destroy | — |
| 47 | [47-effective-agents-patterns](47-effective-agents-patterns/) | Run three LLM agent patterns (prompt-chaining, routing, parallelization) using the Vercel AI SDK inside a createos-sandbox sandbox, with an OpenAI-compatible model proxy. | createSandbox, files.upload, runCommand, sh, destroy | — |
| 48 | [48-agent-governance-mesh](48-agent-governance-mesh/) | Enforce the Microsoft Agent Governance Toolkit across a fleet of networked sandboxes: a policy-engine gov sandbox governs egress-locked agents over a private overlay, with prompt-injection detection, an OWASP prompt-defense gate, a tamper-evident audit log on an S3 disk, a live ingress dashboard, and an SRE kill-switch — provisioning template + network + disk fresh and reaping them all on exit. | templates.create, templates.delete, networks.create, networks.get, networks.delete, disks.create, disks.delete, createSandbox, getEgress, previewUrl, files.upload, files.download, pause, fork, detachDisk, destroy | extra |
| 49 | [49-egress-locked-agent-worker](49-egress-locked-agent-worker/) | Back a Claude Managed Agent with a persistent sandbox whose egress is locked to an allowlist — tool calls reach a co-located private service but cannot exfiltrate to the public internet. | createSandbox, runCommand, setEgress, getEgress, files.download, destroy | extra |
| 50 | [50-cloud-agent-sandbox-tool](50-cloud-agent-sandbox-tool/) | Give a cloud-hosted Claude Managed Agent a run_command tool backed by one createos-sandbox sandbox reused for the whole session, so state survives between tool calls. | createSandbox, runCommand, files.download, destroy | extra |
| 51 | [51-cloud-agent-sandbox-per-call](51-cloud-agent-sandbox-per-call/) | Same cloud Managed Agent, stateless lifecycle: every run_command call spawns a fresh disposable sandbox that is destroyed the moment the command returns. | createSandbox, runCommand, destroy | extra |
| 52 | [52-self-signal-pause-delete](52-self-signal-pause-delete/) | A workload running inside a sandbox pauses or deletes its own sandbox with selfPause() / selfDelete() — no client or credentials, via a loopback agent reachable only from inside. | createSandbox, files.upload, runCommand, selfPause, selfDelete, waitUntilPaused, files.download, destroy | extra |
| 53 | [53-anchor-browser-scrape](53-anchor-browser-scrape/) | Give an OpenAI agent a CreateOS-backed Anchor Browser tool that scrapes a public page from inside the sandbox. | createSandbox, runCommand, files.upload, destroy | extra |
| 54 | [54-managed-process-lifecycle](54-managed-process-lifecycle/) | Start long-running pipe processes and interactive PTYs, send input, replay output, wait, and terminate process trees. | createSandbox, processes.create, processes.list, processes.connect, processes.input, processes.wait, processes.delete, destroy | extra |
| 55 | [55-desktop-vnc-connect](55-desktop-vnc-connect/) | Create a graphical desktop sandbox, capture screenshots, drive basic computer controls, and mint a live noVNC URL. | createSandbox, computer.screen, computer.screens.list, computer.screens.get, computer.screenshot, computer.mouse.move, computer.cursor, computer.setClipboard, computer.clipboard, computer.open, computer.screens.connect, destroy | extra |
| 56 | [56-remote-code-execution](56-remote-code-execution/) | Run Go, Python, and JavaScript submissions in a sandbox and collect stdin, stdout, stderr, exit code, and duration. | createSandbox, files.upload, runCommand, destroy | extra |
| 57 | [57-sandbox-access-token](57-sandbox-access-token/) | Delegate one sandbox to a worker, inspect and rotate its token, then revoke it. | createSandbox, createAccessToken, withAccessToken, runCommand, getAccessToken, rotateAccessToken, disableAccessToken, destroy | — |
| 58 | [58-reusable-snapshots](58-reusable-snapshots/) | Capture a reusable disk snapshot, wait until it is ready, and restore a new sandbox from it. | createSandbox, createSnapshot, snapshots.get, snapshots.delete, destroy | — |
| 59 | [59-checkpoints](59-checkpoints/) | Checkpoint one sandbox directory, modify it, then restore its previous contents. | createSandbox, checkpoints.create, checkpoints.list, checkpoints.restore, checkpoints.delete, destroy | — |
| 60 | [60-private-git-repository](60-private-git-repository/) | Create a private Git source at its default branch, a named revision, or a full commit with command-scoped credentials. | createSandbox, runCommand, destroy | extra |
| 61 | [61-archive-source](61-archive-source/) | Initialize a sandbox from a TAR, tar.gz/tgz, or ZIP archive and use its default project working directory. | createSandbox, runCommand, destroy | — |

Setup `extra` = needs an external service or extra secrets; excluded from CI.

**Notes**

- **02 code-interpreter** — Streaming exec currently 404s on the control plane; the buffered path is the default.
- **03 dev-server-preview-url** — Use http:// previews unless your ingress wildcard has a real TLS cert.
- **10 mcp-browserbase** — **needs extra setup** — Needs a Browserbase account.
- **14 jupyter-singleton** — Fork can occasionally stick in 'pausing' on the control plane.
- **36 self-hosted-agent-worker** — **needs extra setup** — Needs Anthropic managed-agents access.
- **37 self-hosted-sandbox-per-session** — **needs extra setup** — Needs Anthropic managed-agents access.
- **38 s3-disk-ffmpeg-transcode** — **needs extra setup** — Needs an S3-compatible bucket reachable from the createos-sandbox agent.
- **43 crawl4ai-crawler** — Heavy install step (~600 s); needs s-4vcpu-4gb for Chromium headroom.
- **44 claude-changelog-generator** — **needs extra setup** — Needs ANTHROPIC_AUTH_TOKEN + ANTHROPIC_BASE_URL (or ANTHROPIC_API_KEY) for the Claude Messages API inside the sandbox.
- **46 mastra-agent** — Requires an OpenAI-compatible provider (OPENAI_API_URL + OPENAI_API_KEY + OPENAI_MODEL). OTEL_SDK_DISABLED=true is injected into the sandbox to prevent Mastra's OpenTelemetry flush from blocking exit.
- **47 effective-agents-patterns** — ai and @ai-sdk/openai are installed inside the sandbox, not on the host. ci=false because it needs an external LLM proxy.
- **48 agent-governance-mesh** — **needs extra setup** — Needs an S3-compatible bucket (e.g. play.min.io) and an Anthropic-compatible LLM proxy. Builds a custom template + overlay network + S3 disk fresh, then reaps them all on exit.
- **49 egress-locked-agent-worker** — **needs extra setup** — Needs Anthropic managed-agents access.
- **50 cloud-agent-sandbox-tool** — **needs extra setup** — Needs Anthropic managed-agents access (organization key only — no environment key).
- **51 cloud-agent-sandbox-per-call** — **needs extra setup** — Needs Anthropic managed-agents access (organization key only — no environment key).
- **52 self-signal-pause-delete** — **needs extra setup** — The in-sandbox worker installs @nodeops-createos/sandbox from npm, so it needs the 0.7.0 release (selfPause / selfDelete) published.
- **53 anchor-browser-scrape** — **needs extra setup** — Needs an OpenAI API key. ANCHOR_API_KEY is optional; without it the example uses Anchor Agent Access for a limited trial key.
- **54 managed-process-lifecycle** — **needs extra setup** — Needs a control plane with managed process API support.
- **55 desktop-vnc-connect** — **needs extra setup** — Needs desktop:1 and a control plane with computer/VNC API support.
- **56 remote-code-execution** — **needs extra setup** — Needs language runtimes available in devbox:1 and a control plane with exec stdin support.
- **60 private-git-repository** — **needs extra setup** — external service or extra secrets required.

<!-- END GENERATED: examples -->

This catalog is generated from [`manifest.json`](manifest.json), the
machine-readable index of every example. Add or edit an example there, then
run `bun run docs:gen` from the repository root.
