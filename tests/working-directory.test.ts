import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { Sandbox } from "../src/index.ts";
import { commandInDirectory } from "../src/working-directory.ts";
import {
  CREATE_RESPONSE,
  RUNNING_VIEW,
  makeClient,
  success,
  ndjsonResponse,
  streamOf,
} from "./helpers.ts";

test("source directory defaults apply to commands, streams, processes, delegated handles, and forks", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const client = makeClient((url, init) => {
    const path = new URL(String(url)).pathname;
    const body = JSON.parse(String(init.body ?? "{}"));
    calls.push(body);
    if (new URL(String(url)).searchParams.has("stream"))
      return Promise.resolve(ndjsonResponse(streamOf('{"exit_code":0}\n')));
    return Promise.resolve(
      success(
        path === "/v1/sandboxes"
          ? CREATE_RESPONSE
          : path.endsWith("/exec")
            ? { result: { exit_code: 0 }, exec_ms: 1 }
            : RUNNING_VIEW,
      ),
    );
  });
  const sandbox = await client.createSandbox({
    source: { type: "git", url: "https://github.com/team/repo.git" },
  });
  expect(calls[1]?.args).not.toContain("createos-cwd"); // clone runs before the directory exists
  await sandbox.runCommand("printf", ["%s", "$(literal); spaced"], {
    stdin: "input",
    env: { TEST: "value" },
  });
  const body = calls.at(-1)!;
  expect(body.cmd).toBe("sh");
  expect((body.args as string[]).slice(3)).toEqual([
    "/workspace/repo",
    "printf",
    "%s",
    "$(literal); spaced",
  ]);
  expect(body.cwd).toBeUndefined();
  expect(body.stdin).toBe("input");
  expect(body.env).toEqual({ TEST: "value" });
  await sandbox.runCommand("pwd", [], { cwd: "/tmp" });
  expect((calls.at(-1)!.args as string[])[3]).toBe("/tmp");
  await sandbox.runCommand("pwd");
  expect((calls.at(-1)!.args as string[])[3]).toBe("/workspace/repo");
  for await (const event of sandbox.streamCommand("pwd")) expect(event.type).toBe("exit");
  expect((calls.at(-1)!.args as string[])[3]).toBe("/workspace/repo");
  for await (const event of sandbox.streamCommand("pwd", [], { cwd: "/tmp" }))
    expect(event.type).toBe("exit");
  expect((calls.at(-1)!.args as string[])[3]).toBe("/tmp");
  await sandbox.sh("pwd");
  expect((calls.at(-1)!.args as string[])[3]).toBe("/workspace/repo");
  const request = { cmd: "pwd" };
  await sandbox.processes.create(request);
  expect(calls.at(-1)!.cwd).toBe("/workspace/repo");
  expect(request).toEqual({ cmd: "pwd" });
  await sandbox.processes.create({ cmd: "pwd", cwd: "/tmp" });
  expect(calls.at(-1)!.cwd).toBe("/tmp");
  const delegated = sandbox.withAccessToken("offline-delegated");
  expect(delegated.workdir).toBe(sandbox.workdir);
  await delegated.runCommand("pwd");
  expect((calls.at(-1)!.args as string[])[3]).toBe("/workspace/repo");
  const fork = await sandbox.fork();
  expect(fork.workdir).toBe("/workspace/repo");
  const plain = await client.getSandbox("sb_1");
  expect(plain.workdir).toBeUndefined();
  await plain.runCommand("pwd");
  expect(calls.at(-1)!.cmd).toBe("pwd");
  await plain.runCommand("pwd", [], { cwd: "/tmp" });
  expect(calls.at(-1)!.cmd).toBe("sh");
  expect(delegated).toBeInstanceOf(Sandbox);
});

test("cwd validation preserves ordinary commands and rejects invalid overrides", () => {
  expect(commandInDirectory("pwd", [])).toEqual({ cmd: "pwd", args: [] });
  for (const cwd of ["", "relative", "/bad\0path"])
    expect(() => commandInDirectory("pwd", [], cwd)).toThrow("absolute path");
  for (const cmd of ["", "-invalid"])
    expect(() => commandInDirectory(cmd, [], "/tmp")).toThrow("executable");
});

test("real shell keeps cwd, argv, stdin, env, and exit status intact without evaluating their contents", () => {
  const root = mkdtempSync(join(tmpdir(), "createos-cwd-"));
  const directory = join(root, 'repo with spaces; $HOME "quotes"');
  mkdirSync(directory);
  try {
    const arg = 'literal $(touch NEVER_CREATE) ; "quotes"';
    const cmd = commandInDirectory(
      "sh",
      ["-c", 'printf "%s\n%s\n%s\n" "$PWD" "$1" "$TEST"; cat; exit 7', "example", arg],
      directory,
    );
    const result = spawnSync(cmd.cmd, cmd.args, {
      encoding: "utf8",
      input: "stdin value",
      env: { ...process.env, TEST: "environment value" },
    });
    expect(result.status).toBe(7);
    expect(result.stdout).toBe(
      `${realpathSync(directory)}\n${arg}\nenvironment value\nstdin value`,
    );
    const missing = commandInDirectory("printf", ["SHOULD_NOT_RUN"], join(root, "missing"));
    const failed = spawnSync(missing.cmd, missing.args, { encoding: "utf8" });
    expect(failed.status).not.toBe(0);
    expect(failed.stdout).toBe("");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("directory overrides follow symlinks before parent traversal", () => {
  const root = mkdtempSync(join(tmpdir(), "createos-symlink-"));
  try {
    const physical = join(root, "physical");
    mkdirSync(join(physical, "child"), { recursive: true });
    const lexical = join(root, "lexical");
    mkdirSync(lexical);
    symlinkSync(join(physical, "child"), join(lexical, "link"));
    const command = commandInDirectory("pwd", ["-P"], join(lexical, "link") + "/..");
    const result = spawnSync(command.cmd, command.args, { encoding: "utf8" });
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(realpathSync(physical));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
