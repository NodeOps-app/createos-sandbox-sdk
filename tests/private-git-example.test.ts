import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  cloneScript,
  repositoryUrl,
  requireHttpsApiUrl,
  requireCommandSuccess,
} from "../examples/60-private-git-repository/clone.ts";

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
    "https://github.com/team/..git",
    "https://github.com/team/...git",
    "https://github.com/team/.git",
    "https://github.com/team/repo\n",
  ])("rejects unsafe or unsupported URL %s", (url) => {
    expect(() => repositoryUrl(url)).toThrow();
  });

  test("supports dot-prefixed repository names", () => {
    expect(repositoryUrl("https://github.com/team/.github-private")).toBe(
      "https://github.com/team/.github-private.git",
    );
  });

  test("requires HTTPS for the CreateOS API", () => {
    expect(() => requireHttpsApiUrl("https://api.sb.createos.sh")).not.toThrow();
    expect(() => requireHttpsApiUrl("http://api.example.test")).toThrow();
    expect(() => requireHttpsApiUrl("http://localhost:8080")).toThrow();
  });

  test("rejects error-only and nonzero command results", () => {
    expect(() => requireCommandSuccess({ exit_code: 0 })).not.toThrow();
    expect(() => requireCommandSuccess({ error: "failed to start command" })).toThrow();
    expect(() =>
      requireCommandSuccess({ exit_code: 0, error: "failed to start command" }),
    ).toThrow();
    expect(() => requireCommandSuccess({ exit_code: 1 })).toThrow();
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
  exit 97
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
  test("clones a real empty repository without requiring HEAD", async () => {
    const dir = await mkdtemp(join(tmpdir(), "createos-empty-clone-"));
    try {
      const realGit = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
      const remote = join(dir, "empty.git");
      expect(spawnSync(realGit, ["init", "--bare", "--quiet", remote]).status).toBe(0);
      await writeFile(
        join(dir, "git"),
        '#!/bin/sh\nif [ "$5" = clone ]; then\n  "$REAL_GIT" -c credential.helper= clone --depth=1 -- "$EMPTY_REMOTE" "$9"\nelse\n  "$REAL_GIT" "$@"\nfi\n',
        { mode: 0o700 },
      );
      const destination = join(dir, "checkout");
      const result = spawnSync(
        "sh",
        ["-c", cloneScript, "clone-test", "https://github.com/team/repo.git", destination],
        {
          input: "offline-test-value\n",
          encoding: "utf8",
          env: {
            ...process.env,
            PATH: `${dir}:${process.env.PATH}`,
            REAL_GIT: realGit,
            EMPTY_REMOTE: new URL(`file://${remote}`).href,
            TMPDIR: dir,
          },
        },
      );
      expect(result.status).toBe(0);
      expect(existsSync(join(destination, ".git"))).toBe(true);
      expect(
        spawnSync(realGit, ["-C", destination, "rev-parse", "--verify", "HEAD"]).status,
      ).not.toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
