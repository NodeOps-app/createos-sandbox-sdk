import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { prepareGitSource } from "../src/git-source.ts";
import { Sandbox, type GitSource } from "../src/index.ts";
import { CREATE_RESPONSE, makeClient, success } from "./helpers.ts";

const password = "offline-source-test-value";
const source: GitSource = {
  type: "git",
  url: "https://github.com/team/.github-private",
  username: "x-access-token",
  password,
  depth: 3,
};
const cloneOK = { result: { stdout: "", stderr: "", exit_code: 0 }, exec_ms: 1 };

describe("Git source validation", () => {
  test("copies settings, normalizes GitHub URLs, and supports public and other HTTPS repositories", () => {
    const input = { ...source };
    const prepared = prepareGitSource(input, "https://api.example.test");
    input.password = "changed";
    expect(prepared.password).toBe(password);
    expect(prepared.url).toBe("https://github.com/team/.github-private.git");
    expect(
      prepareGitSource(
        { type: "git", url: "https://git.example.test/group/repo.git" },
        "https://api.example.test",
      ),
    ).toEqual({
      url: "https://git.example.test/group/repo.git",
      username: "x-access-token",
      password: "",
      depth: 1,
    });
    expect(
      prepareGitSource(
        { type: "git", url: "HTTPS://github.com/team/repo.git" },
        "https://api.example.test",
      ).url,
    ).toBe("https://github.com/team/repo.git");
  });

  test.each([
    { type: "zip" },
    { url: undefined },
    { url: "not-a-url" },
    { url: "https://github.com/team/repo\n" },
    { url: "http://github.com/team/repo" },
    { url: "https://user:pass@github.com/team/repo" },
    { url: "https://github.com/team/repo?" },
    { url: "https://github.com/team/repo#" },
    { url: "https://github.com/team/.." },
    { url: "https://github.com/team/..git" },
    { url: "https://github.com/team/.git" },
    { url: "https://github.com/team/repo/extra" },
    { username: "" },
    { username: "bad\nname" },
    { password: "bad\rvalue" },
    { password: "bad\0value" },
    { password: "" },
    { depth: 0 },
    { depth: -1 },
    { depth: 1.5 },
    { depth: 2147483648 },
  ])("rejects invalid settings before allocation: %j", (patch) => {
    expect(() =>
      prepareGitSource({ ...source, ...patch } as GitSource, "https://api.example.test"),
    ).toThrow();
  });

  test("rejects HTTP APIs and snapshot/source combinations before sending requests", async () => {
    let calls = 0;
    const client = makeClient(
      () => {
        calls++;
        return Promise.resolve(success(CREATE_RESPONSE));
      },
      { baseUrl: "http://localhost:8080" },
    );
    await expect(client.createSandbox({ source })).rejects.toThrow("HTTPS");
    await expect(client.createSandbox({ source, snapshot_id: "snap_test" })).rejects.toThrow(
      "snapshot_id",
    );
    expect(calls).toBe(0);
  });
});

describe("create-time Git sources", () => {
  test("omits source from create JSON and delivers credentials only on clone stdin", async () => {
    const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
    const client = makeClient((url, init) => {
      const path = new URL(String(url)).pathname;
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      calls.push({ path, body });
      return Promise.resolve(success(path.endsWith("/exec") ? cloneOK : CREATE_RESPONSE));
    });
    const sandbox = await client.createSandbox({ shape: "s", source });
    expect(sandbox.id).toBe("sb_1");
    expect(sandbox.workdir).toBe("/workspace/repo");
    expect(calls).toHaveLength(2);
    expect(calls[0]?.body).toEqual({ shape: "s" });
    expect(JSON.stringify(calls[0])).not.toContain(password);
    expect(calls[1]?.body.stdin).toBe(`x-access-token\n${password}\n`);
    expect(JSON.stringify(calls[1]?.body.args)).not.toContain(password);
    expect(calls[1]?.body.args).toContain("https://github.com/team/.github-private.git");
    expect(calls[1]?.body.args).toContain("3");
  });

  test("Sandbox.create also initializes its Git source", async () => {
    let clones = 0;
    const box = await Sandbox.create(
      { source },
      {
        apiKey: "offline",
        baseUrl: "https://api.example.test",
        fetch: ((_url, init) => {
          if (String(init?.body).includes('"stdin"')) {
            clones++;
            return Promise.resolve(success(cloneOK));
          }
          return Promise.resolve(success(CREATE_RESPONSE));
        }) as typeof fetch,
      },
    );
    expect(box.id).toBe("sb_1");
    expect(clones).toBe(1);
  });

  test.each(["exit", "agent", "transport", "cleanup", "cancel"])(
    "cleans up a failed clone without exposing raw errors: %s",
    async (failure) => {
      const controller = new AbortController();
      const calls: string[] = [];
      const client = makeClient((url, init) => {
        const path = new URL(String(url)).pathname;
        calls.push(init.method + " " + path);
        if (init.method === "DELETE") {
          expect(init.signal?.aborted).toBe(false);
          if (failure === "cleanup") return Promise.reject(new Error(password));
          return Promise.resolve(success({ status: "destroyed" }));
        }
        if (path.endsWith("/exec")) {
          if (failure === "cancel") {
            controller.abort();
            return Promise.reject(new Error(password));
          }
          if (failure === "transport") return Promise.reject(new Error(password));
          return Promise.resolve(
            success({
              result:
                failure === "agent" ? { error: password } : { exit_code: 1, stderr: password },
              exec_ms: 1,
            }),
          );
        }
        return Promise.resolve(success(CREATE_RESPONSE));
      });
      let error: unknown;
      try {
        await client.createSandbox({ source }, { signal: controller.signal });
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(Error);
      expect(String(error)).not.toContain(password);
      expect(String(error)).toContain("sb_1");
      if (failure === "cleanup") expect(String(error)).toContain("cleanup failed");
      expect(calls).toEqual([
        "POST /v1/sandboxes",
        "POST /v1/sandboxes/sb_1/exec",
        "DELETE /v1/sandboxes/sb_1",
      ]);
    },
  );

  test.each([0, 1])("the credential helper is removed after clone exit %i", async (exitCode) => {
    let script = "";
    const client = makeClient((url, init) => {
      if (String(url).endsWith("/exec")) {
        script = JSON.parse(String(init.body)).args[1];
        return Promise.resolve(success(cloneOK));
      }
      return Promise.resolve(success(CREATE_RESPONSE));
    });
    await client.createSandbox({ source });
    const dir = await mkdtemp(join(tmpdir(), "createos-source-"));
    try {
      const realGit = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
      const remote = join(dir, "empty.git");
      expect(spawnSync(realGit, ["init", "--bare", "--quiet", remote]).status).toBe(0);
      await writeFile(
        join(dir, "git"),
        '#!/bin/sh\nset -eu\ntest "$6" = "--depth=3"\ntest "$("$GIT_ASKPASS" "Username for test:")" = x-access-token\ntest "$("$GIT_ASKPASS" "Password for test:")" = "$EXPECTED_PASSWORD"\n! grep -F "$EXPECTED_PASSWORD" "$GIT_ASKPASS"\nprintf "%s" "$GIT_ASKPASS" > "$HELPER_PATH"\nif [ "$CLONE_EXIT" != 0 ]; then exit "$CLONE_EXIT"; fi\n"$REAL_GIT" clone --depth=1 -- "$EMPTY_REMOTE" "$9"\n',
        { mode: 0o700 },
      );
      const checkout = join(dir, "repo");
      const result = spawnSync(
        "sh",
        ["-c", script.replaceAll("/workspace", dir), "source-test", source.url, "3"],
        {
          input: `x-access-token\n${password}\n`,
          encoding: "utf8",
          env: {
            ...process.env,
            PATH: `${dir}:${process.env.PATH}`,
            TMPDIR: dir,
            EXPECTED_PASSWORD: password,
            HELPER_PATH: join(dir, "helper-path"),
            REAL_GIT: realGit,
            EMPTY_REMOTE: new URL(`file://${remote}`).href,
            CLONE_EXIT: String(exitCode),
          },
        },
      );
      expect(result.status).toBe(exitCode);
      expect(existsSync(await readFile(join(dir, "helper-path"), "utf8"))).toBe(false);
      expect(result.stdout + result.stderr).not.toContain(password);
      if (exitCode === 0) expect(existsSync(join(checkout, ".git"))).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

test("normalized URL credentials are rejected before allocation", async () => {
  let calls = 0;
  const client = makeClient(() => {
    calls++;
    return Promise.resolve(success(CREATE_RESPONSE));
  });
  for (const url of [
    "https:////offline-user:offline-pass@git.example.test/repo.git",
    String.raw`https:\offline-user:offline-pass@git.example.test/repo.git`,
    "https://offline-user@git.example.test/repo.git",
  ]) {
    await expect(client.createSandbox({ source: { type: "git", url } })).rejects.toThrow();
  }
  expect(calls).toBe(0);
});

test("actual askpass helper uses prompt prefixes even when the login or host contains Username", async () => {
  let script = "";
  const client = makeClient((url, init) => {
    if (String(url).endsWith("/exec")) {
      script = JSON.parse(String(init.body)).args[1];
      return Promise.resolve(success(cloneOK));
    }
    return Promise.resolve(success(CREATE_RESPONSE));
  });
  await client.createSandbox({ source });
  const helper = script.split("<<'ASKPASS'\n")[1]!.split("\nASKPASS")[0]!;
  for (const [prompt, answer] of [
    ["Username for 'https://Username.example.test':", "UsernameBot"],
    ["Password for 'https://UsernameBot@Username.example.test':", password],
  ]) {
    const result = spawnSync("sh", ["-c", helper, "askpass-test", prompt!], {
      encoding: "utf8",
      env: {
        ...process.env,
        CREATEOS_GIT_USERNAME: "UsernameBot",
        CREATEOS_GIT_PASSWORD: password,
      },
    });
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(answer!);
  }
  const unexpected = spawnSync(
    "sh",
    ["-c", helper, "askpass-test", "Unexpected Username Password"],
    { encoding: "utf8" },
  );
  expect(unexpected.status).not.toBe(0);
  expect(unexpected.stdout).toBe("");
});

test("clone timeout honors per-call and explicit client settings, including zero", async () => {
  for (const factory of ["client", "static"]) {
    for (const [clientTimeout, callTimeout, expectedSignal] of [
      [0, undefined, false],
      [1000, undefined, true],
      [0, 1000, true],
      [1000, 0, false],
      [undefined, undefined, true],
    ] as const) {
      let sawClone = false;
      const config = {
        apiKey: "offline",
        baseUrl: "https://api.example.test",
        ...(clientTimeout === undefined ? {} : { timeoutMs: clientTimeout }),
        fetch: ((url, init) => {
          if (String(url).endsWith("/exec")) {
            sawClone = true;
            expect(init!.signal !== undefined).toBe(expectedSignal);
            return Promise.resolve(success(cloneOK));
          }
          return Promise.resolve(success(CREATE_RESPONSE));
        }) as typeof fetch,
      };
      const options = callTimeout === undefined ? {} : { timeoutMs: callTimeout };
      if (factory === "client")
        await new (
          await import("../src/client.ts")
        ).CreateosSandboxClient(config).createSandbox({ source }, options);
      else await Sandbox.create({ source }, { ...config, ...options });
      expect(sawClone).toBe(true);
    }
  }
});

test("clone timeouts and aborts keep their public types and fresh cleanup without credentialed causes", async () => {
  for (const kind of ["timeout", "cancel"]) {
    const controller = new AbortController();
    let deleted = false;
    const client = makeClient(
      (url, init) => {
        if (init.method === "DELETE") {
          deleted = true;
          expect(init.signal?.aborted).toBe(false);
          return Promise.resolve(success({ status: "destroyed" }));
        }
        if (!String(url).endsWith("/exec")) return Promise.resolve(success(CREATE_RESPONSE));
        return new Promise((_resolve, reject) => {
          init.signal!.addEventListener("abort", () => reject(new Error(password)), { once: true });
          if (kind === "cancel") queueMicrotask(() => controller.abort(new Error(password)));
        });
      },
      { timeoutMs: kind === "timeout" ? 10 : 0 },
    );
    let caught: unknown;
    try {
      await client.createSandbox({ source }, { signal: controller.signal, retry: false });
    } catch (error) {
      caught = error;
    }
    const { CreateosSandboxTimeoutError } = await import("../src/errors.ts");
    if (kind === "timeout") expect(caught).toBeInstanceOf(CreateosSandboxTimeoutError);
    else {
      expect(caught).toBeInstanceOf(DOMException);
      expect((caught as DOMException).name).toBe("AbortError");
    }
    expect(deleted).toBe(true);
    expect(String(caught)).toContain("sb_1");
    expect(String(caught)).not.toContain(password);
    expect((caught as Error).cause).toBeUndefined();
  }
});
