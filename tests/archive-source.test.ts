import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { prepareArchiveSource } from "../src/archive-source.ts";
import {
  CreateosSandboxError,
  CreateosSandboxTimeoutError,
  Sandbox,
  type ArchiveSource,
} from "../src/index.ts";
import { CREATE_RESPONSE, makeClient, success } from "./helpers.ts";

const url = "https://archives.example.test/project.tar.gz?signature=offline-archive-value";
const source: ArchiveSource = { type: "archive", url, stripComponents: 1 };
const initialized = { result: { stdout: "", stderr: "", exit_code: 0 }, exec_ms: 1 };

async function capturedScript(): Promise<string> {
  let script = "";
  const client = makeClient((target, init) => {
    if (String(target).endsWith("/exec")) {
      script = JSON.parse(String(init.body)).args[1];
      return Promise.resolve(success(initialized));
    }
    return Promise.resolve(success(CREATE_RESPONSE));
  });
  await client.createSandbox({ source });
  return script;
}

const fixtureBuilder = String.raw`import base64,io,sys,tarfile,zipfile,stat
format,kind,name=sys.argv[1:]
output=io.BytesIO()
content=b'{"name":"archive-fixture"}'
if format == 'zip':
 with zipfile.ZipFile(output,'w',compression=zipfile.ZIP_DEFLATED) as archive:
  info=zipfile.ZipInfo(name)
  if kind == 'link': info.external_attr=(stat.S_IFLNK | 0o777)<<16
  archive.writestr(info,content)
else:
 with tarfile.open(fileobj=output,mode='w:gz' if format == 'gzip' else 'w:') as archive:
  entry=tarfile.TarInfo(name); entry.mode=0o755
  if kind == 'file': entry.size=len(content); archive.addfile(entry,io.BytesIO(content))
  else:
   entry.type={'link':tarfile.SYMTYPE,'hardlink':tarfile.LNKTYPE,'fifo':tarfile.FIFOTYPE}[kind]
   entry.linkname='outside';archive.addfile(entry)
print(base64.b64encode(output.getvalue()).decode())`;

function executeFixture(
  script: string,
  format: string,
  kind: string,
  name: string,
  strip = 1,
  limit = "",
) {
  const created = spawnSync("python3", ["-c", fixtureBuilder, format, kind, name], {
    encoding: "utf8",
  });
  expect(created.status).toBe(0);
  const root = mkdtempSync(join(tmpdir(), "createos-archive-"));
  const destination = join(root, "repo");
  const bootstrap = `import base64,io,urllib.request\nblob=base64.b64decode(${JSON.stringify(created.stdout.trim())})\nclass FixtureOpener:\n def open(self,*args,**kwargs): return io.BytesIO(blob)\nurllib.request.build_opener=lambda *args: FixtureOpener()\n`;
  let runnable = script.replace("Path('/workspace/repo')", `Path(${JSON.stringify(destination)})`);
  if (limit) runnable = runnable.replace("MAX_DOWNLOAD = 100 * 1024 * 1024", limit);
  const result = spawnSync("python3", ["-c", bootstrap + runnable, String(strip)], {
    encoding: "utf8",
    input: `${url}\n`,
  });
  expect(result.stdout + result.stderr).not.toContain("offline-archive-value");
  return { result, root, destination };
}

describe("archive source preflight", () => {
  test("copies a signed URL and strip count", () => {
    const input = { ...source };
    const prepared = prepareArchiveSource(input, "https://api.example.test");
    input.url = "https://changed.example.test/archive.zip";
    expect(prepared).toEqual({ url, stripComponents: 1 });
    expect(
      prepareArchiveSource(
        { type: "archive", url: "HTTPS://archives.example.test/project.zip" },
        "https://api.example.test",
      ).stripComponents,
    ).toBe(0);
  });
  test.each([
    { type: "zip" },
    { url: "invalid" },
    { url: "http://archives.example.test/project.zip" },
    { url: "https://offline:offline@archives.example.test/project.zip" },
    { url: "https:////offline:offline@archives.example.test/project.zip" },
    { url: "https://archives.example.test/project.zip#fragment" },
    { url: "https://archives.example.test/project.zip\n" },
    { url: String.raw`https:\\archives.example.test\project.zip` },
    { stripComponents: -1 },
    { stripComponents: 33 },
    { stripComponents: 1.5 },
  ])("rejects invalid input before allocation: %j", async (patch) => {
    let calls = 0;
    const client = makeClient(() => {
      calls++;
      return Promise.resolve(success(CREATE_RESPONSE));
    });
    await expect(
      client.createSandbox({ source: { ...source, ...patch } as ArchiveSource }),
    ).rejects.toThrow();
    expect(calls).toBe(0);
  });
  test("rejects HTTP APIs and snapshots", async () => {
    expect(() => prepareArchiveSource(source, "http://api.example.test")).toThrow("HTTPS");
    const client = makeClient(() => {
      throw new Error("must not allocate");
    });
    await expect(client.createSandbox({ source, snapshot_id: "snap-example" })).rejects.toThrow(
      "snapshot_id",
    );
  });
});

test("archive source settings stay out of create JSON and signed URLs travel only in stdin", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const client = makeClient((target, init) => {
    const body = JSON.parse(String(init.body));
    calls.push(body);
    return Promise.resolve(
      success(String(target).endsWith("/exec") ? initialized : CREATE_RESPONSE),
    );
  });
  const sandbox = await client.createSandbox({ shape: "small", source });
  expect(calls[0]).toEqual({ shape: "small" });
  expect(calls[1]!.cmd).toBe("python3");
  expect(calls[1]!.stdin).toBe(`${url}\n`);
  expect(JSON.stringify(calls[1]!.args)).not.toContain("signature=offline");
  expect((calls[1]!.args as string[]).at(-1)).toBe("1");
  expect(sandbox.workdir).toBe("/workspace/repo");
  await sandbox.runCommand("pwd");
  expect((calls[2]!.args as string[])[3]).toBe("/workspace/repo");
});

test("Sandbox.create supports archives", async () => {
  const sandbox = await Sandbox.create(
    { source },
    {
      apiKey: "offline",
      baseUrl: "https://api.example.test",
      fetch: ((target) =>
        Promise.resolve(
          success(String(target).endsWith("/exec") ? initialized : CREATE_RESPONSE),
        )) as typeof fetch,
    },
  );
  expect(sandbox.workdir).toBe("/workspace/repo");
});

test.each(["exit", "agent", "transport", "cleanup", "cancel", "timeout"])(
  "archive failures clean up and redact their URL: %s",
  async (failure) => {
    const controller = new AbortController();
    let deleted = false;
    const client = makeClient((target, init) => {
      if (init.method === "DELETE") {
        deleted = true;
        expect(init.signal?.aborted).toBe(false);
        if (failure === "cleanup") return Promise.reject(new Error(url));
        return Promise.resolve(success({ status: "destroyed" }));
      }
      if (!String(target).endsWith("/exec")) return Promise.resolve(success(CREATE_RESPONSE));
      if (failure === "cancel") {
        controller.abort();
        return Promise.reject(new Error(url));
      }
      if (failure === "transport") return Promise.reject(new Error(url));
      if (failure === "timeout")
        return new Promise((_resolve, reject) => {
          init.signal!.addEventListener("abort", () => reject(new Error(url)), { once: true });
        });
      return Promise.resolve(
        success({
          result: {
            exit_code: failure === "agent" ? 0 : 1,
            error: failure === "agent" ? url : "",
            stderr: url,
          },
        }),
      );
    });
    let caught: unknown;
    try {
      await client.createSandbox(
        { source },
        { signal: controller.signal, timeoutMs: failure === "timeout" ? 10 : 0, retry: false },
      );
    } catch (error) {
      caught = error;
    }
    expect(deleted).toBe(true);
    expect(String(caught)).toContain("sb_1");
    expect(String(caught)).not.toContain(url);
    expect((caught as Error).cause).toBeUndefined();
    if (failure === "cancel") expect((caught as DOMException).name).toBe("AbortError");
    else if (failure === "timeout") expect(caught).toBeInstanceOf(CreateosSandboxTimeoutError);
    else expect(caught).toBeInstanceOf(CreateosSandboxError);
    if (failure === "cleanup") expect(String(caught)).toContain("cleanup failed");
  },
);

test.each(["gzip", "tar", "zip"])(
  "actual %s extraction strips one component and publishes the completed directory",
  async (format) => {
    const run = executeFixture(await capturedScript(), format, "file", "project/package.json");
    try {
      expect(run.result.status).toBe(0);
      expect(JSON.parse(readFileSync(join(run.destination, "package.json"), "utf8")).name).toBe(
        "archive-fixture",
      );
      expect(readdirSync(run.root)).toEqual(["repo"]);
    } finally {
      rmSync(run.root, { recursive: true, force: true });
    }
  },
);

test.each(["../escape", "/absolute", "project/../../escape", String.raw`project\escape`])(
  "actual archive rejects unsafe paths even with stripping: %s",
  async (name) => {
    for (const format of ["gzip", "zip"]) {
      const run = executeFixture(await capturedScript(), format, "file", name);
      try {
        expect(run.result.status).not.toBe(0);
        expect(existsSync(run.destination)).toBe(false);
        expect(readdirSync(run.root)).toEqual([]);
      } finally {
        rmSync(run.root, { recursive: true, force: true });
      }
    }
  },
);

test.each(["link", "hardlink", "fifo"])("actual TAR rejects %s entries", async (kind) => {
  const run = executeFixture(await capturedScript(), "gzip", kind, "project/entry");
  try {
    expect(run.result.status).not.toBe(0);
    expect(existsSync(run.destination)).toBe(false);
  } finally {
    rmSync(run.root, { recursive: true, force: true });
  }
});

test("actual ZIP rejects symlinks and the downloader enforces its limit", async () => {
  for (const [format, kind, limit] of [
    ["zip", "link", ""],
    ["gzip", "file", "MAX_DOWNLOAD = 8"],
  ]) {
    const run = executeFixture(await capturedScript(), format!, kind!, "project/entry", 1, limit!);
    try {
      expect(run.result.status).not.toBe(0);
      expect(existsSync(run.destination)).toBe(false);
    } finally {
      rmSync(run.root, { recursive: true, force: true });
    }
  }
});

test("archive redirect policy permits only HTTPS and caps redirects", async () => {
  const script = (await capturedScript()).split("\ntry:\n    main()")[0]!;
  const assertions = String.raw`
policy=HttpsRedirects()
request=urllib.request.Request('https://archives.example.test/project.tar.gz')
try: policy.redirect_request(request,None,302,'redirect',{},'http://archives.example.test/project.tar.gz')
except ValueError: pass
else: raise AssertionError('accepted HTTPS downgrade')
for index in range(4): policy.redirect_request(request,None,302,'redirect',{},'https://archives.example.test/next.tar.gz')
try: policy.redirect_request(request,None,302,'redirect',{},'https://archives.example.test/next.tar.gz')
except ValueError: pass
else: raise AssertionError('accepted too many redirects')
`;
  const result = spawnSync("python3", ["-c", script + assertions], { encoding: "utf8" });
  expect(result.status).toBe(0);
});
