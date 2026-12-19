import * as http from "node:http";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import {
  CreateosSandboxClient,
  CreateosSandboxConnectionError,
  CreateosSandboxError,
  CreateosSandboxHttp,
  CreateosSandboxRateLimitError,
  CreateosSandboxServerError,
  CreateosSandboxTimeoutError,
  VERSION,
} from "../src/index.ts";
import { resolveConfig } from "../src/config.ts";
import { parseRetryAfterSeconds } from "../src/errors.ts";
import { createNodeTransportFromModules } from "../src/http.ts";
import {
  BASE,
  catchErr,
  errorEnvelope,
  FAST_RETRY,
  jsonResponse,
  makeClient,
  ndjsonResponse,
  streamOf,
  success,
} from "./helpers.ts";

const WHOAMI_OK = { user_id: "u", stats: { running: 0, paused: 0, other: 0, total: 0 } };

class FakeHttp2Request extends EventEmitter {
  readonly #fail: boolean;
  closed = false;
  sentBody: string | Uint8Array | undefined;

  constructor(fail: boolean) {
    super();
    this.#fail = fail;
  }

  end(body?: string | Uint8Array): void {
    this.sentBody = body;
    queueMicrotask(() => {
      if (this.#fail) {
        this.emit("error", new Error("direct transport failed"));
        this.close();
        return;
      }
      this.emit("response", {
        ":status": 200,
        "content-type": "text/plain",
        "x-parts": ["a", "b"],
      });
      this.emit("data", new TextEncoder().encode("direct"));
      this.emit("end");
      this.close();
    });
  }

  close(): void {
    this.closed = true;
    this.emit("close");
  }
}

class FakeHttp2Session extends EventEmitter {
  closed = false;
  destroyed = false;
  referenced = true;
  failNext = false;
  requests: FakeHttp2Request[] = [];
  lastHeaders: Record<string, string> | undefined;

  setLocalWindowSize(bytes: number): void {
    expect(bytes).toBe(16 * 1024 * 1024);
  }

  ref(): void {
    this.referenced = true;
  }

  unref(): void {
    this.referenced = false;
  }

  request(headers: Record<string, string>): FakeHttp2Request {
    this.lastHeaders = headers;
    const request = new FakeHttp2Request(this.failNext);
    this.failNext = false;
    this.requests.push(request);
    return request;
  }
}

function responseFailureTransport(
  reply: (request: FakeHttp2Request) => void,
  options: { connect?: boolean } = {},
) {
  const request = new FakeHttp2Request(false);
  const callbackErrors: unknown[] = [];
  const fallbackCalls: RequestInit[] = [];
  request.end = () => {
    queueMicrotask(() => {
      try {
        reply(request);
      } catch (error) {
        callbackErrors.push(error);
        request.emit("error", error);
      }
    });
  };
  const session = new FakeHttp2Session();
  session.request = () => request;
  class FakePool {
    request() {
      return Promise.resolve({
        body: { arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) },
      });
    }
  }
  const transport = createNodeTransportFromModules(
    BASE,
    {
      Pool: FakePool,
      fetch: (_url: string, init: RequestInit) => {
        fallbackCalls.push(init);
        return Promise.resolve(new Response("fallback"));
      },
    } as unknown as typeof import("undici"),
    {
      connect: () => {
        if (options.connect !== false) queueMicrotask(() => session.emit("connect"));
        return session;
      },
    } as unknown as typeof import("node:http2"),
  );
  return { transport, request, callbackErrors, fallbackCalls };
}

/** A CreateSandboxResponse-shaped body for tests that POST /v1/sandboxes. */
function createSandboxBody(): Record<string, unknown> {
  return {
    id: "sb_1",
    name: "x",
    ip: "10.0.0.2",
    mode: "cold",
    shape: "s",
    rootfs: "r",
    vcpu: 1,
    mem_mib: 256,
    disk_mib: 10240,
    spawn_ms: 1,
    egress: [],
    bandwidth_quota_bytes: 0,
  };
}

const TRACKED_ENV_KEYS = ["CREATEOS_SANDBOX_API_KEY", "CREATEOS_SANDBOX_BASE_URL"] as const;
let savedEnv: Record<string, string | undefined>;

beforeEach(() => {
  savedEnv = {};
  for (const key of TRACKED_ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of TRACKED_ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("retry policy", () => {
  test("retries an idempotent GET on 503, then succeeds", async () => {
    let attempts = 0;
    const client = makeClient(
      () => {
        attempts += 1;
        return Promise.resolve(attempts < 3 ? errorEnvelope("busy", 503, 503) : success(WHOAMI_OK));
      },
      { retry: { maxRetries: 3, baseDelayMs: 1, maxDelayMs: 5 } },
    );
    const who = await client.whoami();
    expect(who.user_id).toBe("u");
    expect(attempts).toBe(3);
  });

  test("throws after exhausting retries", async () => {
    let attempts = 0;
    const client = makeClient(
      () => {
        attempts += 1;
        return Promise.resolve(errorEnvelope("down", 503, 503));
      },
      { retry: FAST_RETRY },
    );
    await expect(client.whoami()).rejects.toBeInstanceOf(CreateosSandboxServerError);
    expect(attempts).toBe(3); // initial + 2 retries
  });

  test("does not retry a non-idempotent POST on an ambiguous 500", async () => {
    let attempts = 0;
    const client = makeClient(
      () => {
        attempts += 1;
        return Promise.resolve(errorEnvelope("boom", 500, 500));
      },
      { retry: { maxRetries: 3, baseDelayMs: 1, maxDelayMs: 5 } },
    );
    await expect(client.createSandbox({ shape: "s" })).rejects.toBeInstanceOf(
      CreateosSandboxServerError,
    );
    expect(attempts).toBe(1);
  });

  test("retries a POST on 503 — the server provably did not process it", async () => {
    let attempts = 0;
    const client = makeClient(
      () => {
        attempts += 1;
        return Promise.resolve(errorEnvelope("no capacity", 503, 503));
      },
      { retry: FAST_RETRY },
    );
    await expect(client.createSandbox({ shape: "s" })).rejects.toBeInstanceOf(
      CreateosSandboxServerError,
    );
    expect(attempts).toBe(3);
  });

  test("idempotent GET retries on 408/500/502/503/504", async () => {
    for (const status of [408, 500, 502, 503, 504]) {
      let attempts = 0;
      const client = makeClient(
        () => {
          attempts += 1;
          return Promise.resolve(errorEnvelope("x", status, status));
        },
        { retry: FAST_RETRY },
      );
      await catchErr(() => client.whoami());
      expect(attempts).toBe(3);
    }
  });

  test("non-idempotent POST does NOT retry on 408/500/502/504", async () => {
    for (const status of [408, 500, 502, 504]) {
      let attempts = 0;
      const client = makeClient(
        () => {
          attempts += 1;
          return Promise.resolve(errorEnvelope("x", status, status));
        },
        { retry: FAST_RETRY },
      );
      await catchErr(() => client.createSandbox({ shape: "s" }));
      expect(attempts).toBe(1);
    }
  });

  test("non-idempotent POST retries on 429", async () => {
    let attempts = 0;
    const client = makeClient(
      () => {
        attempts += 1;
        return Promise.resolve(
          jsonResponse(
            { status: "fail", data: {} },
            { status: 429, headers: { "retry-after": "0" } },
          ),
        );
      },
      { retry: FAST_RETRY },
    );
    await expect(client.createSandbox({ shape: "s" })).rejects.toBeInstanceOf(
      CreateosSandboxRateLimitError,
    );
    expect(attempts).toBe(3);
  });

  test("streaming requests are never retried", async () => {
    let attempts = 0;
    const client = makeClient(
      () => {
        attempts += 1;
        return Promise.resolve(errorEnvelope("busy", 503, 503));
      },
      { retry: FAST_RETRY },
    );
    const err = await catchErr(async () => {
      for await (const event of client.http.stream("GET", "/v1/templates/x/logs", {})) {
        expect(event).toBeDefined();
      }
    });
    expect(err).toBeInstanceOf(CreateosSandboxServerError);
    expect(attempts).toBe(1);
  });
});

describe("transport prewarm", () => {
  test("is a no-op when the caller supplies a custom fetch", async () => {
    let calls = 0;
    const client = makeClient(() => {
      calls += 1;
      return Promise.resolve(success(WHOAMI_OK));
    });

    await client.prewarm();
    expect(calls).toBe(0);
  });

  test("keeps streaming on Undici while buffered requests use direct HTTP/2", async () => {
    const sessions: FakeHttp2Session[] = [];
    const pools: FakePool[] = [];
    class FakePool {
      constructor() {
        pools.push(this);
      }

      request(): Promise<{ body: { arrayBuffer: () => Promise<ArrayBuffer> } }> {
        return Promise.resolve({
          body: { arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) },
        });
      }
    }
    const undiciResponses: Response[] = [];
    const undiciModule = {
      Pool: FakePool,
      fetch: (_url: string, init: RequestInit & { dispatcher?: unknown }) => {
        expect(init.dispatcher).toBe(pools[0]);
        const response = ndjsonResponse(streamOf('{"live":true}\n'));
        undiciResponses.push(response);
        return Promise.resolve(response);
      },
    } as unknown as typeof import("undici");
    const http2Module = {
      connect: (_origin: string, options: import("node:http2").ClientSessionOptions) => {
        expect(options.settings?.initialWindowSize).toBe(8 * 1024 * 1024);
        const session = new FakeHttp2Session();
        sessions.push(session);
        queueMicrotask(() => session.emit("connect"));
        return session;
      },
    } as unknown as typeof import("node:http2");
    const transport = createNodeTransportFromModules(BASE, undiciModule, http2Module);

    await transport.prewarm();
    await transport.prewarm();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.referenced).toBe(false);

    const direct = await transport.fetch(`${BASE}/v1/whoami?q=1`, {
      method: "POST",
      headers: { connection: "close", host: "wrong.test", "x-test": "yes" },
      body: "payload",
    });
    expect(await direct.text()).toBe("direct");
    expect(direct.headers.get("x-parts")).toBe("a,b");
    expect(sessions[0]?.lastHeaders).toMatchObject({
      ":method": "POST",
      ":path": "/v1/whoami?q=1",
      ":authority": "example.test",
      "x-test": "yes",
    });
    expect(sessions[0]?.lastHeaders?.connection).toBeUndefined();
    expect(sessions[0]?.lastHeaders?.host).toBeUndefined();
    expect(sessions[0]?.requests[0]?.sentBody).toBe("payload");
    expect(sessions[0]!.referenced).toBe(false);

    const one = transport.fetch(`${BASE}/one`, { method: "GET" });
    const two = transport.fetch(`${BASE}/two`, { method: "GET" });
    await Promise.resolve();
    const session = sessions[0]!;
    expect(session.referenced).toBe(true);
    let referencedAfterFirstClose = false;
    session.requests[1]!.once("close", () => {
      referencedAfterFirstClose = session.referenced;
    });
    await Promise.all([one, two]);
    expect(referencedAfterFirstClose).toBe(true);
    expect(session.referenced).toBe(false);

    const streamed = await transport.streamFetch(`${BASE}/v1/stream`, { method: "GET" });
    expect(streamed).toBe(undiciResponses[0]!);
    expect(undiciResponses).toHaveLength(1);

    sessions[0]!.failNext = true;
    const fallback = await transport.fetch(`${BASE}/v1/fallback`, { method: "GET" });
    expect(fallback).toBe(undiciResponses[1]!);
    expect(undiciResponses).toHaveLength(2);
    expect(session.referenced).toBe(false);

    sessions[0]!.emit("error", new Error("session failed"));
    expect(await (await transport.fetch(`${BASE}/v1/reconnected`, { method: "GET" })).text()).toBe(
      "direct",
    );
    expect(sessions).toHaveLength(2);

    sessions[1]!.emit("close");
    expect(await (await transport.fetch(`${BASE}/v1/reopened`, { method: "GET" })).text()).toBe(
      "direct",
    );
    expect(sessions).toHaveLength(3);
  });

  test.each(["GET", "POST", "PATCH"])(
    "%s falls back before an HTTP/2 request is sent",
    async (method) => {
      class FakePool {
        request(): Promise<{ body: { arrayBuffer: () => Promise<ArrayBuffer> } }> {
          return Promise.resolve({
            body: { arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) },
          });
        }
      }
      const undiciModule = {
        Pool: FakePool,
        fetch: () => Promise.resolve(new Response("fallback")),
      } as unknown as typeof import("undici");
      const http2Module = {
        connect: () => {
          const session = new FakeHttp2Session();
          queueMicrotask(() => session.emit("error", new Error("connect failed")));
          return session;
        },
      } as unknown as typeof import("node:http2");
      const transport = createNodeTransportFromModules(BASE, undiciModule, http2Module);

      expect(await (await transport.fetch(`${BASE}/v1/fallback`, { method })).text()).toBe(
        "fallback",
      );
    },
  );
});

describe("HTTP/2 response failures", () => {
  test.each([
    {
      name: "headerless end",
      reply: (request: FakeHttp2Request) => {
        request.emit("end");
      },
    },
    {
      name: "invalid response status",
      reply: (request: FakeHttp2Request) => {
        request.emit("response", { ":status": 0 });
        request.emit("end");
      },
    },
    {
      name: "invalid response header",
      reply: (request: FakeHttp2Request) => {
        request.emit("response", { ":status": 200, "x-invalid": "bad\nvalue" });
        request.emit("end");
      },
    },
    {
      name: "response status above the valid range",
      reply: (request: FakeHttp2Request) => {
        request.emit("response", { ":status": 600 });
        request.emit("end");
      },
    },
  ])("$name rejects without escaping the callback", async ({ reply }) => {
    const { transport, callbackErrors, fallbackCalls } = responseFailureTransport(reply);
    const response = await transport.fetch(`${BASE}/v1/whoami`, { method: "GET" });

    expect(await response.text()).toBe("fallback");
    expect(callbackErrors).toEqual([]);
    expect(fallbackCalls).toHaveLength(1);
  });

  test("a stream closing before end settles the request", async () => {
    const { transport, callbackErrors } = responseFailureTransport((request) => {
      request.emit("close");
    });

    expect(await (await transport.fetch(`${BASE}/v1/whoami`, {})).text()).toBe("fallback");
    expect(callbackErrors).toEqual([]);
  });

  test.each(["POST", "PATCH"])(
    "does not replay an ambiguous %s through fallback",
    async (method) => {
      const { transport, callbackErrors, fallbackCalls } = responseFailureTransport((request) => {
        request.emit("end");
      });

      await expect(transport.fetch(`${BASE}/v1/sandboxes`, { method })).rejects.toBeInstanceOf(
        Error,
      );
      expect(callbackErrors).toEqual([]);
      expect(fallbackCalls).toHaveLength(0);
    },
  );

  test("caller cancellation settles a quiet stream without a transport error", async () => {
    const controller = new AbortController();
    const reason = new Error("caller cancelled");
    const { transport, request, fallbackCalls } = responseFailureTransport(() => {
      controller.abort(reason);
    });

    await expect(transport.fetch(`${BASE}/v1/whoami`, { signal: controller.signal })).rejects.toBe(
      reason,
    );
    expect(request.closed).toBe(true);
    expect(fallbackCalls).toHaveLength(0);
  });

  test("removes cancellation handling after a completed response", async () => {
    const controller = new AbortController();
    const { transport, request, fallbackCalls } = responseFailureTransport((stream) => {
      stream.emit("response", { ":status": 200 });
      stream.emit("data", new TextEncoder().encode("complete"));
      stream.emit("end");
    });

    expect(
      await (await transport.fetch(`${BASE}/v1/whoami`, { signal: controller.signal })).text(),
    ).toBe("complete");
    controller.abort();
    expect(request.closed).toBe(false);
    expect(fallbackCalls).toHaveLength(0);
  });

  test("caller cancellation settles a pending connection without another event", async () => {
    const controller = new AbortController();
    const reason = new Error("cancel connection");
    const { transport, request, fallbackCalls } = responseFailureTransport(() => {}, {
      connect: false,
    });
    const response = transport.fetch(`${BASE}/v1/whoami`, { signal: controller.signal });
    controller.abort(reason);

    await expect(response).rejects.toBe(reason);
    expect(request.sentBody).toBeUndefined();
    expect(fallbackCalls).toHaveLength(0);
  });

  test("an unsupported HTTP/2 body falls back before sending a POST", async () => {
    const { transport, fallbackCalls } = responseFailureTransport(() => {});
    const body = new Blob(["payload"]);

    expect(
      await (await transport.fetch(`${BASE}/v1/sandboxes`, { method: "POST", body })).text(),
    ).toBe("fallback");
    expect(fallbackCalls).toHaveLength(1);
    expect(fallbackCalls[0]?.body).toBe(body);
  });
});

describe("node transport (real server, no injected fetch)", () => {
  let server: http.Server;
  let origin: string;

  beforeEach(async () => {
    server = http.createServer((req, res) => {
      if (req.url === "/echo") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "success", data: { ok: true, method: req.method } }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("server has no port");
    origin = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  test("GET falls back to the global fetch when the Node pool fails to initialize", async () => {
    const client = new CreateosSandboxHttp(resolveConfig({ baseUrl: origin, apiKey: "sk" }));
    const data = await client.request<{ ok: boolean; method: string }>("GET", "/echo");
    expect(data).toEqual({ ok: true, method: "GET" });
  });

  test("POST with a JSON body falls back to the global fetch", async () => {
    const client = new CreateosSandboxHttp(resolveConfig({ baseUrl: origin, apiKey: "sk" }));
    const data = await client.request<{ ok: boolean; method: string }>("POST", "/echo", {
      body: { hello: "world" },
    });
    expect(data).toEqual({ ok: true, method: "POST" });
  });

  test("prewarm resolves without effect when the pool never initialized", async () => {
    const client = new CreateosSandboxHttp(resolveConfig({ baseUrl: origin, apiKey: "sk" }));
    await expect(client.prewarm()).resolves.toBeUndefined();
  });
});

describe("parseRetryAfterSeconds", () => {
  test("parses delta-seconds", () => {
    expect(parseRetryAfterSeconds("7")).toBe(7);
    expect(parseRetryAfterSeconds("0")).toBe(0);
  });

  test("parses an HTTP-date in the future to a non-negative delay", () => {
    const future = new Date(Date.now() + 60_000).toUTCString();
    const seconds = parseRetryAfterSeconds(future);
    expect(seconds).toBeGreaterThan(50);
    expect(seconds).toBeLessThanOrEqual(61);
  });

  test("clamps a past HTTP-date to 0", () => {
    const past = new Date(Date.now() - 60_000).toUTCString();
    expect(parseRetryAfterSeconds(past)).toBe(0);
  });

  test("returns undefined for unparseable or missing values", () => {
    expect(parseRetryAfterSeconds("not-a-date")).toBeUndefined();
    expect(parseRetryAfterSeconds(null)).toBeUndefined();
  });
});

describe("timeouts and cancellation", () => {
  test("a fired timeout surfaces as CreateosSandboxTimeoutError", async () => {
    const client = makeClient(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
      { retry: false, timeoutMs: 5 },
    );
    await expect(client.whoami()).rejects.toBeInstanceOf(CreateosSandboxTimeoutError);
  });

  test("user-supplied AbortSignal cancellation propagates the original abort", async () => {
    const controller = new AbortController();
    controller.abort();
    const client = makeClient(
      (_url, init) =>
        new Promise((resolve, reject) => {
          if (init.signal?.aborted) reject(new DOMException("aborted", "AbortError"));
          else resolve(success(WHOAMI_OK));
        }),
      { retry: false },
    );
    const err = await catchErr(() => client.whoami({ signal: controller.signal }));
    expect(err.name).toBe("AbortError");
  });

  test("a non-abort fetch rejection becomes CreateosSandboxConnectionError", async () => {
    const client = makeClient(() => Promise.reject(new TypeError("dns")), { retry: false });
    await expect(client.whoami()).rejects.toBeInstanceOf(CreateosSandboxConnectionError);
  });
});

describe("auth headers", () => {
  test("sends X-Api-Key on authenticated requests and omits it for auth:false probes", async () => {
    let sawKeyOnHealth: boolean | undefined;
    let sawKeyOnWhoami: string | null | undefined;
    const client = makeClient(
      (url, init) => {
        if (String(url).endsWith("/healthz")) {
          sawKeyOnHealth = (init.headers as Headers).has("x-api-key");
          return Promise.resolve(success({ up: true }));
        }
        sawKeyOnWhoami = (init.headers as Headers).get("x-api-key");
        return Promise.resolve(success(WHOAMI_OK));
      },
      { apiKey: "sk_test" },
    );
    await client.healthz();
    await client.whoami();
    expect(sawKeyOnHealth).toBe(false);
    expect(sawKeyOnWhoami).toBe("sk_test");
  });

  test("apiKey auth strips higher-priority generic credential headers", async () => {
    let headers: Headers | undefined;
    const client = makeClient(
      (_url, init) => {
        headers = init.headers as Headers;
        return Promise.resolve(success(WHOAMI_OK));
      },
      {
        apiKey: "sk_test",
        headers: {
          Authorization: "Bearer stale",
          "X-Access-Token": "stale",
          "X-Auth-Token": "stale",
          Cookie: "sid=abc",
          "Proxy-Authorization": "Basic xyz",
          "X-CSRF-Token": "csrf",
        },
      },
    );
    await client.whoami();
    expect(headers?.has("authorization")).toBe(false);
    expect(headers?.has("x-access-token")).toBe(false);
    expect(headers?.has("x-auth-token")).toBe(false);
    expect(headers?.has("cookie")).toBe(false);
    expect(headers?.has("proxy-authorization")).toBe(false);
    expect(headers?.has("x-csrf-token")).toBe(false);
    expect(headers?.get("x-api-key")).toBe("sk_test");
  });

  test("authHeaders mode replaces credentials and drops the rest", async () => {
    let headers: Headers | undefined;
    const client = new CreateosSandboxClient({
      baseUrl: BASE,
      authHeaders: { "X-Custom-Auth": "tok" },
      fetch: ((_url: string, init: RequestInit) => {
        headers = init.headers as Headers;
        return Promise.resolve(success(WHOAMI_OK));
      }) as unknown as typeof fetch,
    });
    await client.whoami();
    expect(headers?.get("x-custom-auth")).toBe("tok");
    expect(headers?.has("x-api-key")).toBe(false);
  });

  test("auth:false strips every credential header supplied by the caller", async () => {
    let headers: Headers | undefined;
    const client = makeClient(
      (_url, init) => {
        headers = init.headers as Headers;
        return Promise.resolve(success({ up: true }));
      },
      { apiKey: "sk_test", headers: { Authorization: "Bearer x", Cookie: "s=1" } },
    );
    await client.healthz();
    expect(headers?.has("authorization")).toBe(false);
    expect(headers?.has("cookie")).toBe(false);
    expect(headers?.has("x-api-key")).toBe(false);
  });

  test("authHeaders are also stripped on auth:false probes", async () => {
    let headers: Headers | undefined;
    const client = new CreateosSandboxClient({
      baseUrl: BASE,
      authHeaders: { "X-Custom-Auth": "tok" },
      fetch: ((_url: string, init: RequestInit) => {
        headers = init.headers as Headers;
        return Promise.resolve(success({ up: true }));
      }) as unknown as typeof fetch,
    });
    await client.healthz();
    expect(headers?.has("x-custom-auth")).toBe(false);
  });

  test("requires an apiKey (or authHeaders) for authenticated requests", async () => {
    const client = new CreateosSandboxClient({
      baseUrl: BASE,
      fetch: (() => Promise.resolve(success(WHOAMI_OK))) as unknown as typeof fetch,
      retry: false,
    });
    await expect(client.whoami()).rejects.toBeInstanceOf(CreateosSandboxError);
  });

  test("reads apiKey and baseUrl from environment variables", async () => {
    process.env.CREATEOS_SANDBOX_API_KEY = "sk_env";
    process.env.CREATEOS_SANDBOX_BASE_URL = "https://env.test";
    let seenUrl = "";
    let seenKey: string | null | undefined;
    const client = new CreateosSandboxClient({
      fetch: ((url: string, init: RequestInit) => {
        seenUrl = String(url);
        seenKey = (init.headers as Headers).get("x-api-key");
        return Promise.resolve(success(WHOAMI_OK));
      }) as unknown as typeof fetch,
    });
    await client.whoami();
    expect(seenUrl).toBe("https://env.test/v1/whoami");
    expect(seenKey).toBe("sk_env");
  });

  test("sends a versioned User-Agent and an X-Fc-Runtime header", async () => {
    let ua = "";
    let runtime = "";
    const client = makeClient((_url, init) => {
      ua = (init.headers as Headers).get("user-agent") ?? "";
      runtime = (init.headers as Headers).get("x-fc-runtime") ?? "";
      return Promise.resolve(success({ up: true }));
    });
    await client.healthz();
    expect(ua.startsWith(`createos-sandbox-sdk/${VERSION} `)).toBe(true);
    expect(runtime.length).toBeGreaterThan(0);
  });
});

describe("URL building", () => {
  test("preserves a base URL path prefix", async () => {
    let pathname = "";
    const client = makeClient(
      (url) => {
        pathname = new URL(String(url)).pathname;
        return Promise.resolve(success({ ...createSandboxBody(), status: "running" }));
      },
      { baseUrl: "https://example.test/prefix" },
    );
    await client.getSandbox("sb_1");
    expect(pathname).toBe("/prefix/v1/sandboxes/sb_1");
  });

  test("refuses to dispatch to a non-base origin (credential exfiltration guard)", async () => {
    const client = makeClient(() => Promise.resolve(success({})));
    await expect(client.http.request("GET", "https://evil.test/steal", {})).rejects.toBeInstanceOf(
      CreateosSandboxError,
    );
  });
});

describe("observability hooks", () => {
  test("onRequest and onResponse fire with method, attempt, status, requestId, durationMs", async () => {
    const events: Array<Record<string, unknown>> = [];
    const client = makeClient(
      () =>
        Promise.resolve(
          success(
            { ...createSandboxBody(), status: "running" },
            { headers: { "x-request-id": "req-1" } },
          ),
        ),
      {
        retry: false,
        hooks: {
          onRequest: (ctx) => {
            events.push({ kind: "req", ...ctx });
          },
          onResponse: (ctx) => {
            events.push({ kind: "res", ...ctx });
          },
        },
      },
    );
    await client.getSandbox("sb_xyz");
    expect(events.map((e) => e.kind)).toEqual(["req", "res"]);
    expect(events[0]?.method).toBe("GET");
    expect(events[0]?.attempt).toBe(1);
    expect(events[1]?.status).toBe(200);
    expect(events[1]?.requestId).toBe("req-1");
    expect(typeof events[1]?.durationMs).toBe("number");
  });

  test("hook header payloads redact the API key", async () => {
    let captured: Record<string, string> = {};
    const client = makeClient(
      () => Promise.resolve(success({ ...createSandboxBody(), status: "running" })),
      {
        apiKey: "sk_secret_should_not_appear",
        retry: false,
        hooks: {
          onRequest: (ctx) => {
            captured = ctx.headers;
          },
        },
      },
    );
    await client.getSandbox("sb_a");
    expect(captured["x-api-key"]).toBe("redacted");
    expect(JSON.stringify(captured).includes("sk_secret_should_not_appear")).toBe(false);
  });

  test("a throwing hook never crashes the request", async () => {
    const client = makeClient(() => Promise.resolve(success(WHOAMI_OK)), {
      retry: false,
      hooks: {
        onRequest: () => {
          throw new Error("hook boom");
        },
        onResponse: () => {
          throw new Error("hook boom");
        },
      },
    });
    const who = await client.whoami();
    expect(who.user_id).toBe("u");
  });

  test("hook url payload redacts sensitive query params", async () => {
    let url = "";
    const client = makeClient(() => Promise.resolve(success({})), {
      apiKey: "sk",
      retry: false,
      hooks: {
        onRequest: (ctx) => {
          url = ctx.url;
        },
      },
    });
    await client.http.request("GET", "/v1/whoami", { query: { token: "sk_leak" } });
    expect(url).toContain("token=redacted");
    expect(url.includes("sk_leak")).toBe(false);
  });

  test("hook url payload strips userinfo from the base URL", async () => {
    let url = "";
    const client = new CreateosSandboxClient({
      apiKey: "sk",
      baseUrl: "https://user:pass@redacted.test",
      retry: false,
      fetch: (() => Promise.resolve(success({}))) as unknown as typeof fetch,
      hooks: {
        onRequest: (ctx) => {
          url = ctx.url;
        },
      },
    });
    await client.http.request("GET", "/v1/whoami");
    expect(url.includes("user")).toBe(false);
    expect(url.includes("pass")).toBe(false);
    expect(url).toContain("redacted.test");
  });

  test("onRetry fires with reason, status, attempt and delayMs", async () => {
    let attempts = 0;
    const events: Array<Record<string, unknown>> = [];
    const client = makeClient(
      () => {
        attempts += 1;
        return Promise.resolve(attempts < 2 ? errorEnvelope("busy", 503, 503) : success(WHOAMI_OK));
      },
      {
        retry: FAST_RETRY,
        hooks: {
          onRetry: (ctx) => {
            events.push({ ...ctx });
          },
        },
      },
    );
    await client.whoami();
    expect(events.length).toBe(1);
    expect(events[0]?.reason).toBe("status");
    expect(events[0]?.status).toBe(503);
    expect(events[0]?.attempt).toBe(1);
    expect(typeof events[0]?.delayMs).toBe("number");
  });

  test("hook headers report the Content-Type actually sent with a body", async () => {
    let captured: Record<string, string> = {};
    const client = makeClient(() => Promise.resolve(success({ ok: true })), {
      retry: false,
      hooks: {
        onRequest: (ctx) => {
          captured = ctx.headers;
        },
      },
    });
    await client.http.request("POST", "/v1/sandboxes", { body: { shape: "s" } });
    // The Content-Type is set while building the body; the hook payload is
    // derived from those same headers, so it must be visible to observers.
    expect(captured["content-type"]).toBe("application/json");
  });

  test("stream fires onRequest and onResponse like buffered requests", async () => {
    const events: string[] = [];
    const client = makeClient(() => Promise.resolve(ndjsonResponse(streamOf('{"v":1}\n'))), {
      retry: false,
      hooks: {
        onRequest: () => {
          events.push("req");
        },
        onResponse: (ctx) => {
          events.push("res");
          expect(ctx.status).toBe(200);
        },
      },
    });
    const out: unknown[] = [];
    for await (const item of client.http.stream("GET", "/v1/stream")) {
      out.push(item);
    }
    expect(events).toEqual(["req", "res"]);
    expect(out).toEqual([{ v: 1 }]);
  });

  test("stream yields an NDJSON event before the response body closes", async () => {
    const encoder = new TextEncoder();
    let bodyController: ReadableStreamDefaultController<Uint8Array> | undefined;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        bodyController = controller;
      },
    });
    const client = makeClient(() => Promise.resolve(ndjsonResponse(body)), { retry: false });
    const iterator = client.http.stream<{ step: number }>("GET", "/v1/stream");

    const firstEvent = iterator.next();
    bodyController?.enqueue(encoder.encode('{"step":1}\n'));

    await expect(firstEvent).resolves.toEqual({ done: false, value: { step: 1 } });
    bodyController?.close();
    await expect(iterator.next()).resolves.toEqual({ done: true, value: undefined });
  });
});

test("buffered and streamed API requests reject redirects before forwarding credentials", async () => {
  const requests: RequestInit[] = [];
  const client = makeClient((_url, init) => {
    requests.push(init);
    expect(init.redirect).toBe("error");
    return Promise.reject(new TypeError("redirect refused"));
  });
  await expect(
    client.http.request("POST", "/v1/sandboxes/sb_1/exec", {
      body: { stdin: "offline-value" },
      retry: false,
    }),
  ).rejects.toBeInstanceOf(CreateosSandboxConnectionError);
  try {
    for await (const frame of client.http.stream("POST", "/v1/sandboxes/sb_1/exec", {
      body: { stdin: "offline-value" },
    }))
      expect(frame).toBeUndefined();
  } catch (error) {
    expect(error).toBeInstanceOf(CreateosSandboxConnectionError);
  }
  expect(requests).toHaveLength(2);
});
