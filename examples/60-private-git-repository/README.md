# Clone a private Git repository

Create a sandbox with a Git `source`. The SDK clones into `/workspace/repo`
before returning the handle, so application code does not need a shell script
or credential helper. Requires the SDK version containing create-time Git sources.

From the repository root:

```sh
export CREATEOS_SANDBOX_API_KEY="your-createos-api-key"
export GIT_REPO_URL="https://github.com/your-org/private-repo.git"
# Load GIT_ACCESS_TOKEN from your environment or secret manager.
bun run build
cd examples
bun install
cd 60-private-git-repository
bun index.ts
```

The example uses `devbox:1`, which includes Git and CA certificates. Custom root
filesystems must provide them. Use a fine-grained GitHub token with Contents: Read,
or a current GitHub App installation token. The SDK also accepts public HTTPS
repositories without credentials and other HTTPS Git hosts with suitable credentials.

The SDK validates the source before allocating a sandbox. It requires an HTTPS
CreateOS API URL and a credential-free HTTPS Git URL; query strings and fragments
are rejected. Source settings are SDK-only and excluded from the create API JSON.
Credentials travel only in clone-command stdin, not arguments, repository URLs,
creation settings, or saved Git configuration. Git redirects and credential
storage are disabled. The temporary helper is deleted on command exit.

Initialization uses a shallow depth of one by default, supports empty repositories
and dot-prefixed names, and does not initialize submodules or Git LFS. The checkout
path is `/workspace/repo`, which becomes the default working directory for
commands, streams, and managed processes created through the returned handle.

If initialization fails, the SDK attempts to destroy the newly created sandbox.
Its error includes the sandbox ID and whether cleanup failed, without raw Git
output or the credentialed request. Retry deletion manually if cleanup failed.
On success, the caller owns the handle and must destroy it when finished.
The example requests a ten-minute lifetime as a fallback for interrupted clients;
pause/resume does not extend it, and expiry cleanup is asynchronous.

The token remains accessible to the clone process and the service handling the
command. Use trusted images and keep request-body logging disabled when sending
secrets. The live example needs repository credentials and is excluded from
TypeScript nightly example discovery.

Sandboxes created from a Git source default commands, streams, and managed
processes to `/workspace/repo`. A per-command absolute working directory
overrides this default for that call. The default belongs to the SDK handle,
is preserved by delegated handles and forks, and is not restored when connecting
to an existing sandbox by ID. File-transfer paths keep their existing behavior.

Set `GIT_REVISION` to select a branch, tag, or full commit ID. Omit it to clone the
default branch. Explicit revisions use detached HEAD and require SDK `0.10.0`.
The configured shallow depth also applies when fetching a revision.
