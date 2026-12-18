/** Accept only credential-free GitHub HTTPS clone URLs. */
export function repositoryUrl(value: string): string {
  if (!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?$/.test(value)) {
    throw new Error(
      "GIT_REPO_URL must be https://github.com/OWNER/REPO.git without credentials or query parameters",
    );
  }
  if (value.split("/").some((part) => part === "." || part === "..")) {
    throw new Error("GIT_REPO_URL must name a GitHub repository");
  }
  return value.endsWith(".git") ? value : `${value}.git`;
}

// The token arrives on stdin, never in arguments or the saved origin URL.
// The helper contains no credentials and is removed on both success and failure.
export const cloneScript = String.raw`
set -eu
umask 077
IFS= read -r GIT_ACCESS_TOKEN
export GIT_ACCESS_TOKEN
helper=$(mktemp)
trap 'rm -f "$helper"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
cat > "$helper" <<'ASKPASS'
#!/bin/sh
case "$1" in
  *Username*) printf '%s\n' 'x-access-token' ;;
  *Password*) printf '%s\n' "$GIT_ACCESS_TOKEN" ;;
  *) exit 1 ;;
esac
ASKPASS
chmod 700 "$helper"
export GIT_ASKPASS="$helper" GIT_TERMINAL_PROMPT=0
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null LC_ALL=C
mkdir -p "$(dirname "$2")"
git -c credential.helper= -c http.followRedirects=false clone --depth=1 -- "$1" "$2"
unset GIT_ACCESS_TOKEN
git -C "$2" rev-parse HEAD
`;
