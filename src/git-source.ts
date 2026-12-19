import { CreateosSandboxError, CreateosSandboxTimeoutError } from "./errors.js";
import type { Sandbox } from "./sandbox.js";
import type { GitSource, RequestOptions } from "./types.js";

interface PreparedGitSource {
  url: string;
  username: string;
  password: string;
  depth: number;
}

/** Validate and copy the SDK-only source before creating a billable sandbox. */
export function prepareGitSource(source: GitSource, baseUrl: string): PreparedGitSource {
  if (new URL(baseUrl).protocol !== "https:")
    throw new TypeError("Git sources require an HTTPS CreateOS API URL");
  if (
    source.type !== "git" ||
    typeof source.url !== "string" ||
    Array.from(source.url).some((character) => character <= " " || character === "\u007f")
  )
    throw new TypeError("Invalid Git source URL or type");
  let url: URL;
  try {
    url = new URL(source.url);
  } catch {
    throw new TypeError("Invalid Git source URL");
  }
  if (
    url.protocol !== "https:" ||
    !url.hostname ||
    !!url.username ||
    !!url.password ||
    source.url.includes("\\") ||
    source.url.split("/")[2]?.includes("@") ||
    source.url.includes("?") ||
    source.url.includes("#")
  )
    throw new TypeError(
      "Git sources require an HTTPS clone URL without credentials, query parameters, or fragments",
    );
  if (url.hostname === "github.com") {
    const path = source.url
      .replace(/^https:\/\/[^/]+/i, "")
      .split("/")
      .slice(1);
    const name = path[1]?.replace(/\.git$/, "");
    if (
      path.length !== 2 ||
      !path[0] ||
      !name ||
      [".", ".."].includes(name) ||
      !/^[A-Za-z0-9_.-]+$/.test(name) ||
      !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(path[0])
    )
      throw new TypeError("Invalid GitHub repository URL");
    if (!url.pathname.endsWith(".git")) url.pathname += ".git";
  }
  const username = source.username ?? "x-access-token";
  const password = source.password ?? "";
  if (
    typeof username !== "string" ||
    !username ||
    typeof password !== "string" ||
    ["\r", "\n", "\0"].some((character) => (username + password).includes(character)) ||
    (source.username !== undefined && !password)
  )
    throw new TypeError(
      "Git credentials must be single-line strings; username requires a password",
    );
  const depth = source.depth ?? 1;
  if (!Number.isInteger(depth) || depth < 1 || depth > 2147483647)
    throw new TypeError("Git depth must be a positive 32-bit integer");
  return { url: url.toString(), username, password, depth };
}

const cloneScript = String.raw`set -eu
umask 077
command -v git >/dev/null
IFS= read -r CREATEOS_GIT_USERNAME
IFS= read -r CREATEOS_GIT_PASSWORD
export CREATEOS_GIT_USERNAME CREATEOS_GIT_PASSWORD
helper_dir=$(mktemp -d)
trap 'rm -rf "$helper_dir"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
cat > "$helper_dir/askpass" <<'ASKPASS'
#!/bin/sh
case "$1" in
  'Username for '*) printf '%s\n' "$CREATEOS_GIT_USERNAME" ;;
  'Password for '*) printf '%s\n' "$CREATEOS_GIT_PASSWORD" ;;
  *) exit 1 ;;
esac
ASKPASS
chmod 700 "$helper_dir/askpass"
unset GIT_CONFIG_COUNT GIT_CONFIG_PARAMETERS GIT_DIR GIT_WORK_TREE GIT_TEMPLATE_DIR
unset GIT_TRACE GIT_TRACE_PACKET GIT_TRACE_CURL GIT_CURL_VERBOSE
export GIT_ASKPASS="$helper_dir/askpass" GIT_TERMINAL_PROMPT=0 LC_ALL=C
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
mkdir -p /workspace
git -c credential.helper= -c http.followRedirects=false clone --depth="$2" -- "$1" /workspace/repo
unset CREATEOS_GIT_USERNAME CREATEOS_GIT_PASSWORD
`;

/** Clone once; discard raw errors and use a fresh cleanup budget on failure. */
export async function initializeGitSource(
  sandbox: Sandbox,
  source: PreparedGitSource,
  options: RequestOptions,
): Promise<void> {
  try {
    const cloned = await sandbox.runCommand(
      "sh",
      ["-c", cloneScript, "createos-git-source", source.url, String(source.depth)],
      {
        ...options,
        timeoutMs: options.timeoutMs ?? 180_000,
        retry: false,
        stdin: `${source.username}\n${source.password}\n`,
      },
    );
    if (cloned.result.exit_code !== 0 || cloned.result.error) throw new Error("Git clone failed");
  } catch (error) {
    let cleanupFailed = false;
    try {
      await sandbox.destroy({ timeoutMs: 30_000, retry: false });
    } catch {
      cleanupFailed = true;
    }
    const message = `Git source initialization failed for sandbox ${sandbox.id}; ${cleanupFailed ? "cleanup failed, destroy it manually" : "sandbox destruction requested"}. Check Git, CA certificates, and repository access.`;
    if (options.signal?.aborted) throw new DOMException(message, "AbortError");
    if (error instanceof CreateosSandboxTimeoutError)
      throw new CreateosSandboxTimeoutError(message);
    throw new CreateosSandboxError(message);
  }
}
