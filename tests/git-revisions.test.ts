import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { prepareGitSource } from "../src/git-source.ts";
import { CREATE_RESPONSE, makeClient, success } from "./helpers.ts";
import type { GitSource } from "../src/index.ts";

const source: GitSource = { type: "git", url: "https://github.com/team/repo.git" };
test.each(["main", "feature/source", "v1.0.0", "refs/tags/v1.0.0", "a".repeat(40), "b".repeat(64)])(
  "accepts branch/tag/commit revision %s",
  (revision) => {
    expect(prepareGitSource({ ...source, revision }, "https://api.example.test").revision).toBe(
      revision,
    );
  },
);
test.each([
  "",
  "@",
  "-option",
  "/absolute",
  "trailing/",
  "trailing.",
  "a..b",
  "a@{b",
  "a b",
  "a\nb",
  "a~b",
  "a^b",
  "a:b",
  "a?b",
  "a*b",
  "a[b",
  String.raw`a\b`,
  "a//b",
  "a/.hidden",
  "a/ref.lock",
])("rejects invalid revision before allocation: %s", async (revision) => {
  let requests = 0;
  const client = makeClient(() => {
    requests++;
    throw new Error("must not allocate");
  });
  await expect(client.createSandbox({ source: { ...source, revision } })).rejects.toThrow(
    "revision",
  );
  expect(requests).toBe(0);
});

test("real revision script selects a branch, tag, and historical full commit at depth one", async () => {
  let script = "";
  const client = makeClient((url, init) => {
    if (String(url).endsWith("/exec")) {
      const request = JSON.parse(String(init.body));
      script = request.args[1];
      expect(request.args.at(-1)).toBe("main");
      return Promise.resolve(success({ result: { exit_code: 0 }, exec_ms: 1 }));
    }
    return Promise.resolve(success(CREATE_RESPONSE));
  });
  await client.createSandbox({ source: { ...source, revision: "main" } });
  const root = mkdtempSync(join(tmpdir(), "createos-revision-"));
  const repository = join(root, "origin");
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.test",
    GIT_COMMITTER_NAME: "Fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.test",
  };
  const git = (...args: string[]) => {
    const result = spawnSync("git", ["-c", "commit.gpgsign=false", ...args], {
      encoding: "utf8",
      env,
    });
    expect(result.status).toBe(0);
    return result.stdout.trim();
  };
  try {
    git("init", "--quiet", "--initial-branch=main", repository);
    writeFileSync(join(repository, "file"), "main");
    git("-C", repository, "add", ".");
    git("-C", repository, "commit", "--quiet", "-m", "initial");
    const commit = git("-C", repository, "rev-parse", "HEAD");
    git("-C", repository, "tag", "v1.0.0");
    git("-C", repository, "checkout", "--quiet", "-b", "feature/source");
    writeFileSync(join(repository, "file"), "branch");
    git("-C", repository, "commit", "--quiet", "-am", "branch");
    git("-C", repository, "branch", "tag");
    git("-C", repository, "branch", "+plus");
    for (const [index, [revision, expected]] of [
      ["main", "main"],
      ["v1.0.0", "main"],
      [commit, "main"],
      ["feature/source", "branch"],
      ["tag", "branch"],
      ["+plus", "branch"],
    ].entries()) {
      const directory = join(root, `workspace-${index}`);
      const result = spawnSync(
        "sh",
        [
          "-c",
          script.replaceAll("/workspace", directory),
          "revision-test",
          new URL(`file://${repository}`).href,
          "1",
          revision!,
        ],
        { encoding: "utf8", input: "x-access-token\n\n", env },
      );
      expect(result.status).toBe(0);
      expect(readFileSync(join(directory, "repo/file"), "utf8")).toBe(expected!);
      expect(git("-C", join(directory, "repo"), "rev-parse", "--is-shallow-repository")).toBe(
        "true",
      );
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
