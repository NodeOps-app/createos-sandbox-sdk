# @nodeops-createos/sandbox

TypeScript SDK for [CreateOS Sandbox](https://createos.sh) — launch isolated
sandboxes, run commands, move files, expose services, and manage disks and
networks. `createSandbox()` returns a stateful `Sandbox` handle, errors are a
typed hierarchy, and the transport retries transient failures automatically.

Zero runtime dependencies. ESM-only. Runs on Node 20+, Bun, Deno, Cloudflare
Workers, Vercel Edge, and the browser.

## Install

```sh
npm install @nodeops-createos/sandbox
# or: bun add @nodeops-createos/sandbox
```

Requires Node 20+ (or any runtime with global `fetch`, `ReadableStream`, and
`AbortSignal.any` — Bun, Deno, modern edge runtimes).

## Quick start

Run untrusted, model-generated Python with a network allowlist, a timeout, and
guaranteed cleanup:

```ts
import { CreateosSandboxClient } from "@nodeops-createos/sandbox";

// baseUrl from CREATEOS_SANDBOX_BASE_URL, apiKey from CREATEOS_SANDBOX_API_KEY
const client = new CreateosSandboxClient();

const sandbox = await client.createSandbox({
  shape: "s-1vcpu-1gb",
  rootfs: "devbox:1",
  labels: { team: "backend", environment: "test" },
  timeout_minutes: 10,
  sigterm_before_expiry: true,
  // Egress allowlist: the sandbox reaches PyPI and nothing else.
  egress: ["pypi.org:443", "*.pythonhosted.org:443"],
});

try {
  await sandbox.files.upload("/tmp/script.py", "print(sum(range(10)))\n");

  const { result } = await sandbox.runCommand("python3", ["/tmp/script.py"], {
    timeoutMs: 300_000, // 5 minutes, then the request aborts
  });

  console.log(result.stdout, result.exit_code); // "45\n" 0
} finally {
  await sandbox.destroy(); // always tear down — sandboxes bill while running
}
```

Omit `egress` (or pass `["*"]`) to allow all outbound traffic. For a sandbox
with an expiry, `timeout_minutes` accepts 2–1440 whole minutes and starts when
the sandbox first reaches `running`; activity and pause/resume do not extend it.
`sigterm_before_expiry` requests a best-effort warning to managed workloads
during the final minute and requires `timeout_minutes`.

For a sandbox
that outlives one command — a dev server, a session an agent returns to — let
it pause itself when idle instead of destroying it:

```ts
const sandbox = await client.createSandbox({
  shape: "s-1vcpu-1gb",
  rootfs: "devbox:1",
  auto_pause_after_seconds: 300, // idle 5 min → paused, disk + memory preserved
});

// ...later, from anywhere:
await sandbox.resume(); // back to running, processes intact
```

Capture a reusable disk or full snapshot when you need to create new sandboxes
from the same prepared state:

```ts
let snapshot = await sandbox.createSnapshot({ type: "disk", name: "configured-workspace" });
snapshot = await client.snapshots.get(snapshot.id); // poll until ready
const restored = await client.createSandbox({ snapshot_id: snapshot.id });
```

Disk snapshots capture the filesystem. Full snapshots also retain memory and
must be restored with their captured CPU, memory, and disk sizes. Snapshot
capture requires a running source sandbox with no attached external disks.
Each account may retain up to five snapshots across both types. See the runnable
[snapshot example](examples/58-reusable-snapshots/).

Use a checkpoint for fast local file history inside one running
sandbox:

```ts
const checkpoint = await sandbox.checkpoints.create({
  path: "/workspace/project",
  name: "before-update",
});
await sandbox.checkpoints.restore(checkpoint.id);
await sandbox.checkpoints.delete(checkpoint.id);
```

Checkpoints restore to their original path, do not capture memory, and
disappear with the sandbox. System directories, mount points, overlapping
paths, and paths containing special files or hard links are rejected. See the
[checkpoint example](examples/59-checkpoints/).

`baseUrl` defaults to the production CreateOS Sandbox API; override it via the
constructor or `CREATEOS_SANDBOX_BASE_URL`. `createSandbox` blocks until the
sandbox reaches `running`. Shapes, quotas, and concurrency caps are listed in
[Concepts](https://createos.sh/docs/Sandbox/Concepts).

## Documentation

Full docs follow the [Diátaxis](https://diataxis.fr/) framework and live under
[`docs/`](docs/index.md):

- **[Quickstart](docs/quickstart.md)** — install, authenticate, first sandbox
- **[Tutorial](docs/tutorial.md)** — build an AI app generator end to end
- **[How-to guides](docs/how-to/)** — files, lifecycle, services, disks, streaming, errors, observability
- **[API reference](docs/reference/)** — every class, method, and type
- **[Explanation](docs/explanation/)** — the sandbox model, the handle model, lifecycle, reliability
- **[Examples](docs/examples.md)** — runnable programs, one per directory under [`examples/`](examples/)

For AI agents and tools: the machine-readable index is [`llms.txt`](llms.txt)
and the full corpus is bundled in [`llms-full.txt`](llms-full.txt)
([llmstxt.org](https://llmstxt.org/)).

## About CreateOS

[CreateOS](https://createos.sh) is the execution and governance platform for
production AI agents and apps. This SDK exposes CreateOS Sandbox for agent
runtimes, code execution, preview services, persistent disks, and networked
sandbox workflows.

For product updates and engineering notes, read the
[CreateOS Sandbox docs and blog](https://createos.sh/docs/Sandbox/Overview).

## Key facts

- **Zero runtime dependencies, ESM-only** — a hand-written `fetch` client.
- **Typed errors** — a `CreateosSandboxError` hierarchy with HTTP status →
  class mapping. See [errors](docs/reference/errors.md).
- **Automatic retries** — idempotent requests retry on transient failures with
  backoff, jitter, and `Retry-After`. See [reliability](docs/explanation/reliability.md).
- **Streaming, ingress, snapshots** — NDJSON command streaming, per-sandbox
  preview URLs, and pause / fork / resume.
- **Delegated access** — issue, inspect, rotate, or disable a token scoped to
  one sandbox. See the [example](examples/57-sandbox-access-token/).

<!-- MESH:START — generated by fc/scripts/gen-mesh.mjs from fc/mesh.json. Do not edit by hand. -->

## The CreateOS Sandbox family

One control plane, six SDKs, a CLI, the public docs and the agent
integrations, kept behaviourally in step. A change to any shared surface is
expected to ripple across the rest.

| repo | what it is | package |
| --- | --- | --- |
| [createos-go-sdk](https://github.com/NodeOps-app/createos-go-sdk) | Go SDK | `github.com/NodeOps-app/createos-go-sdk` |
| [createos-python-sdk](https://github.com/NodeOps-app/createos-python-sdk) | Python SDK | `createos-sandbox` |
| [createos-rust-sdk](https://github.com/NodeOps-app/createos-rust-sdk) | Rust SDK | `createos` |
| [createos-csharp-sdk](https://github.com/NodeOps-app/createos-csharp-sdk) | C# / .NET SDK | `CreateOS.Sandbox` |
| [createos-java-sdk](https://github.com/NodeOps-app/createos-java-sdk) | Java SDK | `sh.createos:createos-java-sdk` |
| [createos-cli](https://github.com/nodeops-app/createos-cli) | Go CLI (`createos`) | — |
| [createos-v2-landing](https://github.com/NodeOps-app/createos-v2-landing) | public docs — `apps/docs/src/pages/Sandbox/` | — |
| [createos-plugin](https://github.com/NodeOps-app/createos-plugin) | integrations monorepo — plugins for 8 agent hosts | — |

Working **in** this repository? [`AGENTS.md`](AGENTS.md) carries the full
cross-repo map and the ripple protocol.

<!-- MESH:END -->

## Contributing

Working **in** this repository? See [`AGENTS.md`](AGENTS.md) for the contributor
and agent guide. Commits are gated by `.pre-commit-config.yaml` (lint, format,
typecheck, tests, docs-sync).

## License

See [LICENSE](LICENSE).

## Create from a Git repository

Pass a Git source to the create request. The SDK clones into `/workspace/repo`
before returning the handle, excludes source settings from the create API body,
and attempts sandbox destruction if cloning fails. Both API and clone URLs must
use HTTPS. The root filesystem must include Git and CA certificates (`devbox:1`
does). Credentials are supplied only through clone-command stdin; raw clone
errors are withheld.

```ts
import { Sandbox } from "@nodeops-createos/sandbox";

const sandbox = await Sandbox.create({
  shape: "s-1vcpu-1gb", rootfs: "devbox:1",
  source: {
    type: "git", url: "https://github.com/your-org/private-repo.git",
    username: "x-access-token", password: process.env.GIT_ACCESS_TOKEN!, depth: 1,
  },
});
// The repository is ready at /workspace/repo. Destroy the handle when finished.
await sandbox.destroy();
```

Requires the `0.9.0` SDK release; until it is published, use the source
checkout. See the [runnable example](examples/60-private-git-repository/README.md) for setup, credential handling, and
cleanup. Omit credentials for public HTTPS repositories.

Sandboxes created from a Git source default commands, streams, and managed
processes to `/workspace/repo`. A per-command absolute working directory
overrides this default for that call. The default belongs to the SDK handle,
is preserved by delegated handles and forks, and is not restored when connecting
to an existing sandbox by ID. File-transfer paths keep their existing behavior.

## Archive sources and Git revisions

Archive initialization and Git revision selection require SDK `0.10.0` or newer.
A Git source accepts `revision` for a branch, tag, or full commit ID; an explicit
revision is fetched at the configured depth and checked out in detached HEAD.

```ts
const sandbox = await Sandbox.create({
  shape: "s-1vcpu-1gb", rootfs: "devbox:1",
  source: { type: "archive", url: "https://example.com/project.tar.gz" },
});
try {
  await sandbox.runCommand("ls"); // /workspace/repo
} finally {
  await sandbox.destroy();
}
```

Archives support TAR, tar.gz/tgz, and ZIP. The image needs Python 3 and CA
certificates. `stripComponents` removes 0–32 leading path components (default 0).
Signed URL queries are supported and sent only through initialization stdin.
Downloads are capped at 100 MiB, expanded data at 512 MiB, and entries at 10,000.
Links, traversal, absolute paths, and special files are rejected. Failed
initialization requests cleanup; a successful handle belongs to the caller.
See the [archive example](examples/61-archive-source/README.md) for a runnable URL.
