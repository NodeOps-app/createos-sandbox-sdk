import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { cloneScript, repositoryUrl } from "../examples/60-private-git-repository/clone.ts";

describe("private repository example", () => {
  test("accepts GitHub HTTPS URLs and adds the clone suffix", () => {
    expect(repositoryUrl("https://github.com/team/repo")).toBe("https://github.com/team/repo.git");
    expect(repositoryUrl("https://github.com/team/repo.git")).toBe(
      "https://github.com/team/repo.git",
    );
  });

  test.each([
    "https://user:password@github.com/team/repo.git",
    "https://github.com.evil.test/team/repo.git",
    "http://github.com/team/repo.git",
    "https://github.com/team/repo.git?token=value",
    "https://github.com/team/repo.git#fragment",
    "https://github.com/team/..",
    "https://github.com/team/repo;echo",
    "git@github.com:team/repo.git",
  ])("rejects unsafe or unsupported URL %s", (url) => {
    expect(() => repositoryUrl(url)).toThrow();
  });

  test.each([0, 1])("removes the credential helper after clone exit %i", async (exitCode) => {
    const dir = await mkdtemp(join(tmpdir(), "createos-git-example-"));
    try {
      const fakeGit = join(dir, "git");
      const trace = join(dir, "helper-path");
      await writeFile(
        fakeGit,
        String.raw`#!/bin/sh
set -eu
if [ "$1" = '-C' ]; then
  test -z "${"${GIT_ACCESS_TOKEN+x}"}"
  printf '%040d\n' 1
  exit 0
fi
test "$2" = 'credential.helper='
test "$4" = 'http.followRedirects=false'
test "$5" = clone
test "$8" = 'https://github.com/team/repo.git'
test "$("$GIT_ASKPASS" 'Username for https://github.com:')" = 'x-access-token'
test "$("$GIT_ASKPASS" 'Password for https://github.com:')" = "$EXPECTED_TOKEN"
! grep -F "$EXPECTED_TOKEN" "$GIT_ASKPASS"
printf '%s' "$GIT_ASKPASS" > "$TRACE_FILE"
exit "$CLONE_EXIT"
`,
        { mode: 0o700 },
      );
      const token = "offline-test-value-$-with-spaces";
      const result = spawnSync(
        "sh",
        ["-c", cloneScript, "clone-test", "https://github.com/team/repo.git", join(dir, "repo")],
        {
          input: `${token}\n`,
          encoding: "utf8",
          env: {
            ...process.env,
            PATH: `${dir}:${process.env.PATH}`,
            TMPDIR: dir,
            EXPECTED_TOKEN: token,
            TRACE_FILE: trace,
            CLONE_EXIT: String(exitCode),
          },
        },
      );
      expect(result.status).toBe(exitCode);
      const helper = await readFile(trace, "utf8");
      expect(existsSync(helper)).toBe(false);
      expect(result.stdout).not.toContain(token);
      expect(result.stderr).not.toContain(token);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
