# 60 - Clone a private Git repository

Clone a private GitHub repository inside a CreateOS sandbox using the existing
`CreateosSandboxClient.createSandbox()` and `runCommand()` APIs. No SDK API changes are required.

From the SDK repository root:

```sh
bun run build
cd examples
bun install
cd 60-private-git-repository
cp .env.example .env
# Edit .env with your CreateOS credentials, repository URL, and GitHub token.
bun index.ts
```

Use a fine-grained personal access token restricted to the target repository,
or a GitHub App installation token, with Contents: Read access. The example
accepts only HTTPS GitHub repository URLs without embedded credentials, query
parameters, or fragments. SSH and other Git providers are outside this example.

Git and CA certificates are installed before the token is sent. The clone reads
the token from command stdin and supplies it through a temporary `GIT_ASKPASS`
helper. The token is never placed in command arguments, the helper file, sandbox
creation settings, or the saved `.git/config` origin URL. Credential helpers and
HTTP redirects are disabled for the clone. The token is available to the clone
process and its children; this does not hide it from privileged sandbox processes
or from the service handling the command. Use a trusted sandbox and keep request
body logging disabled when sending secrets.

The script removes the helper when the command exits, including a failed clone,
and destroys the sandbox in `finally`. The ten-minute sandbox lifetime provides
an additional cleanup bound if the host application is interrupted. Add build or
analysis commands at the marked point in `index.ts`; those commands do not receive
the token. This example does not initialize submodules or download Git LFS objects.

Requires a private repository token, so it is excluded from the nightly examples
workflow. Typechecking and offline credential-flow tests do not require a token.

The CreateOS API endpoint must use HTTPS; HTTP overrides are rejected before
creating a sandbox or sending credentials. Empty repositories and dot-prefixed
repository names such as `.github-private` are supported.
