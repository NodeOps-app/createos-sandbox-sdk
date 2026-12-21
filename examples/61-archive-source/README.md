# Create from an archive

Use `source: { type: "archive", url, stripComponents }` to initialize
`/workspace/repo` before sandbox creation returns. TAR, tar.gz/tgz, and ZIP are
supported. The default example uses a public SDK package archive and strips its
`package/` wrapper directory.

```sh
bun run build
cd examples
bun install
cd 61-archive-source
cp .env.example .env
# Set CREATEOS_SANDBOX_API_KEY in .env.
bun index.ts
```

The image needs Python 3 and CA certificates; `devbox:1` includes both. Set
`ARCHIVE_URL` for another archive and `ARCHIVE_STRIP_COMPONENTS` for its
layout. The SDK default strips zero components; this example strips one.

Signed URL query parameters are supported. Embedded URL credentials, fragments,
and non-HTTPS URLs are rejected. The URL is passed in command stdin and omitted
from create JSON, command arguments, and error diagnostics. Archive downloads
follow at most five HTTPS redirects.

Limits: 100 MiB download, 512 MiB expanded data, and 10,000 entries or filesystem
nodes. Absolute paths, parent traversal, links, special files, and duplicate file
paths fail initialization. Files are staged before `/workspace/repo` is published.
No project code is executed during extraction. `stripComponents` accepts 0–32.

Commands, streams, and managed processes default to `/workspace/repo`; per-call
working directories still override it. Initialization failure requests sandbox
destruction. The caller destroys a successful handle in `finally`.

Requires TypeScript SDK `0.10.0` or newer. Run this checkout when that version is
not available from your package registry.
