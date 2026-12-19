import { commandInDirectory } from "./working-directory.js";
// The Sandbox handle: a stateful object returned by CreateosSandboxClient that owns a
// sandbox id and exposes lifecycle, command, file and network operations.

import { createClient } from "./client.js";
import { DEFAULT_WAIT_MS } from "./config.js";
import { CreateosSandboxError, CreateosSandboxTimeoutError } from "./errors.js";
import { encodePath, type CreateosSandboxHttp } from "./http.js";
import { pollUntil } from "./poll.js";
import type {
  AddSSHPubkeysResponse,
  AttachDiskOptions,
  BandwidthView,
  ComputerButtonRequest,
  ComputerClickRequest,
  ComputerClipboard,
  ComputerCreateScreenRequest,
  ComputerDragRequest,
  ComputerLaunchRequest,
  ComputerListWindowsOptions,
  ComputerOpenRequest,
  ComputerPoint,
  ComputerPressRequest,
  ComputerScreen,
  ComputerScreenConnection,
  ComputerScreenGeometry,
  ComputerScreenId,
  ComputerScreenOptions,
  ComputerScreenshotOptions,
  ComputerScrollRequest,
  ComputerTypeRequest,
  ComputerWindow,
  ComputerWindowGeometry,
  ComputerWindowMoveRequest,
  ComputerWindowResizeRequest,
  CreateCheckpointRequest,
  CreateSandboxOptions,
  CreateSandboxRequest,
  CreateSnapshotRequest,
  DestroyedResponse,
  Checkpoint,
  CheckpointRestoreResponse,
  DetachDiskOptions,
  DiskDetachedResponse,
  EgressView,
  ExecOptions,
  ExecResponse,
  ExecStreamEvent,
  ExecStreamFrame,
  ManagedProcess,
  ManagedProcessConnectEvent,
  ManagedProcessConnectFrame,
  ManagedProcessConnectOptions,
  ManagedProcessCreateRequest,
  ManagedProcessDeleteOptions,
  ManagedProcessInputResponse,
  ManagedProcessListResponse,
  ManagedProcessSignal,
  ManagedProcessWaitOptions,
  CreateosSandboxClientOptions,
  ForkSandboxRequest,
  OKResponse,
  PatchSandboxRequest,
  RequestOptions,
  ResizeSandboxResponse,
  SandboxDiskView,
  SandboxAccessTokenCreateResponse,
  SandboxAccessTokenMetadata,
  SandboxStatus,
  SandboxView,
  SnapshotView,
  WaitOptions,
} from "./types.js";

const DEFAULT_PORT_READY_TIMEOUT_MS = 30_000;
const PORT_READY_BUFFER_MS = 5_000;
const DEFAULT_PORT_READY_INTERVAL_MS = 200;

// IPv4 dotted quad (loose; intentionally permissive), bracket-stripped IPv6
// hex+colon, or a DNS hostname (RFC 1123 label rules, no trailing dot).
// Anything else is rejected — the value is interpolated into a bash command
// inside the guest, so we must refuse shell metacharacters categorically.
const PORT_READY_HOST_RE = /^[A-Za-z0-9](?:[A-Za-z0-9.\-:]{0,253}[A-Za-z0-9])?$/;

function assertValidPort(port: number): void {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new CreateosSandboxError(`Invalid port: ${port}. Must be an integer in 1-65535.`);
  }
}

function encodeBase64(data: Uint8Array): string {
  const maybeBuffer = (
    globalThis as { Buffer?: { from(data: Uint8Array): { toString(enc: "base64"): string } } }
  ).Buffer;
  if (maybeBuffer) return maybeBuffer.from(data).toString("base64");

  let binary = "";
  for (const byte of data) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decodeBase64Utf8(data: string): string {
  const maybeBuffer = (
    globalThis as {
      Buffer?: { from(data: string, enc: "base64"): { toString(enc: "utf8"): string } };
    }
  ).Buffer;
  if (maybeBuffer) return maybeBuffer.from(data, "base64").toString("utf8");

  const binary = atob(data);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** Checkpoint operations scoped to one running sandbox. */
export class SandboxCheckpoints {
  readonly #http: CreateosSandboxHttp;
  readonly #sandboxId: string;

  constructor(http: CreateosSandboxHttp, sandboxId: string) {
    this.#http = http;
    this.#sandboxId = sandboxId;
  }

  #path(checkpointId?: string, suffix = ""): string {
    const base = `/v1/sandboxes/${encodePath(this.#sandboxId)}/checkpoints`;
    return checkpointId === undefined ? base : `${base}/${encodePath(checkpointId)}${suffix}`;
  }

  /** Creates a checkpoint of one eligible directory. */
  create(request: CreateCheckpointRequest, options: RequestOptions = {}): Promise<Checkpoint> {
    return this.#http.request<Checkpoint>("POST", this.#path(), {
      ...options,
      body: request,
    });
  }

  /** Lists checkpoints from oldest to newest. */
  list(options: RequestOptions = {}): Promise<Checkpoint[]> {
    return this.#http.request<Checkpoint[]>("GET", this.#path(), options);
  }

  /** Restores a checkpoint to its original directory path. */
  restore(checkpointId: string, options: RequestOptions = {}): Promise<CheckpointRestoreResponse> {
    return this.#http.request<CheckpointRestoreResponse>(
      "POST",
      this.#path(checkpointId, "/restore"),
      options,
    );
  }

  /** Deletes one checkpoint record and its retained layer. */
  async delete(checkpointId: string, options: RequestOptions = {}): Promise<void> {
    await this.#http.request<Record<string, never>>("DELETE", this.#path(checkpointId), options);
  }
}

/**
 * File transfer scoped to one sandbox. Reached via `sandbox.files`.
 *
 * Every method also throws {@link CreateosSandboxServerError} on a 5xx response and
 * {@link CreateosSandboxConnectionError} on network failure.
 */
export class SandboxFiles {
  readonly #http: CreateosSandboxHttp;
  readonly #sandboxId: string;

  constructor(http: CreateosSandboxHttp, sandboxId: string) {
    this.#http = http;
    this.#sandboxId = sandboxId;
  }

  /**
   * Uploads raw bytes to an absolute path inside the sandbox.
   *
   * @throws {CreateosSandboxValidationError} when the path is invalid or the body is rejected.
   * @throws {CreateosSandboxNotFoundError} when the sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * await sandbox.files.upload("/srv/index.html", "<h1>Hello</h1>");
   */
  async upload(path: string, data: BodyInit, options: RequestOptions = {}): Promise<void> {
    await this.#http.request("PUT", `/v1/sandboxes/${encodePath(this.#sandboxId)}/files`, {
      ...options,
      query: { path },
      rawBody: data,
      contentType: "application/octet-stream",
    });
  }

  /**
   * Downloads a file from the sandbox as raw bytes.
   *
   * @throws {CreateosSandboxNotFoundError} when the sandbox or the path does not exist.
   * @throws {CreateosSandboxValidationError} when the path is invalid.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * const buf = await sandbox.files.download("/etc/os-release");
   * console.log(new TextDecoder().decode(buf));
   */
  async download(path: string, options: RequestOptions = {}): Promise<ArrayBuffer> {
    const url = `/v1/sandboxes/${encodePath(this.#sandboxId)}/files`;
    const response = await this.#http.requestRaw("GET", url, {
      ...options,
      query: { path },
    });
    if (!response.ok) {
      await this.#http.throwForResponse(response, "GET", url);
    }
    return response.arrayBuffer();
  }
}

/**
 * Managed process and PTY operations scoped to one sandbox. Reached via
 * `sandbox.processes`.
 */
export class SandboxProcesses {
  readonly #http: CreateosSandboxHttp;
  readonly #sandboxId: string;

  constructor(
    http: CreateosSandboxHttp,
    sandboxId: string,
    readonly workdir?: string,
  ) {
    this.#http = http;
    this.#sandboxId = sandboxId;
  }

  #path(suffix = ""): string {
    return `/v1/sandboxes/${encodePath(this.#sandboxId)}/processes${suffix}`;
  }

  /** Starts a managed pipe process or PTY inside the sandbox. */
  create(
    request: ManagedProcessCreateRequest,
    options: RequestOptions = {},
  ): Promise<ManagedProcess> {
    return this.#http.request<ManagedProcess>("POST", this.#path(), {
      ...options,
      body: { ...request, cwd: request.cwd ?? this.workdir },
    });
  }

  /** Lists managed processes and PTYs retained in this sandbox. */
  list(options: RequestOptions = {}): Promise<ManagedProcessListResponse> {
    return this.#http.request<ManagedProcessListResponse>("GET", this.#path(), options);
  }

  /** Fetches one managed process or PTY by id. */
  get(processId: string, options: RequestOptions = {}): Promise<ManagedProcess> {
    return this.#http.request<ManagedProcess>(
      "GET",
      this.#path(`/${encodePath(processId)}`),
      options,
    );
  }

  /**
   * Replays and follows output from a managed process or PTY. Data frames are
   * decoded from base64 into UTF-8 strings.
   */
  async *connect(
    processId: string,
    options: ManagedProcessConnectOptions = {},
  ): AsyncGenerator<ManagedProcessConnectEvent> {
    const { after, ...rest } = options;
    const frames = this.#http.stream<ManagedProcessConnectFrame>(
      "GET",
      this.#path(`/${encodePath(processId)}/connect`),
      { ...rest, query: { after } },
    );
    for await (const frame of frames) {
      if (frame.type === "data") {
        yield {
          type: "data",
          seq: frame.seq,
          stream: frame.stream,
          data: decodeBase64Utf8(frame.data_base64),
        };
      } else if (frame.type === "exit") {
        yield {
          type: "exit",
          ...(frame.exit_code !== undefined ? { exitCode: frame.exit_code } : {}),
          ...(frame.signal !== undefined ? { signal: frame.signal } : {}),
        };
      } else if (frame.type === "heartbeat") {
        yield { type: "heartbeat" };
      } else {
        yield {
          type: "error",
          message: frame.error,
          ...(frame.oldest_available_seq !== undefined
            ? { oldestAvailableSeq: frame.oldest_available_seq }
            : {}),
        };
      }
    }
  }

  /** Writes UTF-8 input to a pipe process or PTY. */
  input(
    processId: string,
    data: string,
    options: RequestOptions = {},
  ): Promise<ManagedProcessInputResponse> {
    return this.inputBytes(processId, new TextEncoder().encode(data), options);
  }

  /** Writes binary input to a pipe process or PTY. */
  inputBytes(
    processId: string,
    data: Uint8Array,
    options: RequestOptions = {},
  ): Promise<ManagedProcessInputResponse> {
    return this.#http.request<ManagedProcessInputResponse>(
      "POST",
      this.#path(`/${encodePath(processId)}/input`),
      { ...options, body: { data_base64: encodeBase64(data) } },
    );
  }

  /** Closes stdin for a pipe process. PTYs reject this operation. */
  closeStdin(processId: string, options: RequestOptions = {}): Promise<OKResponse> {
    return this.#http.request<OKResponse>(
      "POST",
      this.#path(`/${encodePath(processId)}/stdin/close`),
      options,
    );
  }

  /** Resizes a PTY. Pipe processes reject this operation. */
  resize(
    processId: string,
    size: { rows: number; cols: number },
    options: RequestOptions = {},
  ): Promise<OKResponse> {
    return this.#http.request<OKResponse>("POST", this.#path(`/${encodePath(processId)}/resize`), {
      ...options,
      body: size,
    });
  }

  /** Sends a signal such as `SIGINT`, `SIGTERM`, or `SIGKILL`. */
  signal(
    processId: string,
    signal: ManagedProcessSignal,
    options: RequestOptions = {},
  ): Promise<OKResponse> {
    return this.#http.request<OKResponse>("POST", this.#path(`/${encodePath(processId)}/signal`), {
      ...options,
      body: { signal },
    });
  }

  /** Long-polls until the process leader or complete process tree exits. */
  wait(processId: string, options: ManagedProcessWaitOptions = {}): Promise<ManagedProcess> {
    const { scope, waitTimeoutMs, ...rest } = options;
    return this.#http.request<ManagedProcess>("GET", this.#path(`/${encodePath(processId)}/wait`), {
      ...rest,
      query: { scope, timeout_ms: waitTimeoutMs },
    });
  }

  /** Terminates a managed process tree with SIGTERM, then cgroup kill after the grace period. */
  delete(processId: string, options: ManagedProcessDeleteOptions = {}): Promise<ManagedProcess> {
    const { graceMs, ...rest } = options;
    return this.#http.request<ManagedProcess>("DELETE", this.#path(`/${encodePath(processId)}`), {
      ...rest,
      query: { grace_ms: graceMs },
    });
  }
}

/**
 * Mouse operations for a sandbox desktop screen. Reached via
 * `sandbox.computer.mouse`.
 */
export class SandboxComputerMouse {
  readonly #http: CreateosSandboxHttp;
  readonly #basePath: string;

  constructor(http: CreateosSandboxHttp, basePath: string) {
    this.#http = http;
    this.#basePath = basePath;
  }

  move(point: ComputerPoint, options: ComputerScreenOptions = {}): Promise<OKResponse> {
    const { screenId, ...rest } = options;
    return this.#http.request<OKResponse>("POST", `${this.#basePath}/mouse/move`, {
      ...rest,
      query: { screen_id: screenId },
      body: point,
    });
  }

  click(
    request: ComputerClickRequest = {},
    options: ComputerScreenOptions = {},
  ): Promise<OKResponse> {
    const { screenId, ...rest } = options;
    return this.#http.request<OKResponse>("POST", `${this.#basePath}/mouse/click`, {
      ...rest,
      query: { screen_id: screenId },
      body: request,
    });
  }

  scroll(
    request: ComputerScrollRequest = {},
    options: ComputerScreenOptions = {},
  ): Promise<OKResponse> {
    const { screenId, ...rest } = options;
    return this.#http.request<OKResponse>("POST", `${this.#basePath}/mouse/scroll`, {
      ...rest,
      query: { screen_id: screenId },
      body: request,
    });
  }

  drag(request: ComputerDragRequest, options: ComputerScreenOptions = {}): Promise<OKResponse> {
    const { screenId, ...rest } = options;
    return this.#http.request<OKResponse>("POST", `${this.#basePath}/mouse/drag`, {
      ...rest,
      query: { screen_id: screenId },
      body: request,
    });
  }

  down(
    request: ComputerButtonRequest = {},
    options: ComputerScreenOptions = {},
  ): Promise<OKResponse> {
    const { screenId, ...rest } = options;
    return this.#http.request<OKResponse>("POST", `${this.#basePath}/mouse/down`, {
      ...rest,
      query: { screen_id: screenId },
      body: request,
    });
  }

  up(
    request: ComputerButtonRequest = {},
    options: ComputerScreenOptions = {},
  ): Promise<OKResponse> {
    const { screenId, ...rest } = options;
    return this.#http.request<OKResponse>("POST", `${this.#basePath}/mouse/up`, {
      ...rest,
      query: { screen_id: screenId },
      body: request,
    });
  }
}

/**
 * Keyboard operations for a sandbox desktop screen. Reached via
 * `sandbox.computer.keyboard`.
 */
export class SandboxComputerKeyboard {
  readonly #http: CreateosSandboxHttp;
  readonly #basePath: string;

  constructor(http: CreateosSandboxHttp, basePath: string) {
    this.#http = http;
    this.#basePath = basePath;
  }

  type(
    request: ComputerTypeRequest | string,
    options: ComputerScreenOptions = {},
  ): Promise<OKResponse> {
    const { screenId, ...rest } = options;
    const body = typeof request === "string" ? { text: request } : request;
    return this.#http.request<OKResponse>("POST", `${this.#basePath}/keyboard/type`, {
      ...rest,
      query: { screen_id: screenId },
      body,
    });
  }

  press(
    keys: ComputerPressRequest | string[],
    options: ComputerScreenOptions = {},
  ): Promise<OKResponse> {
    const { screenId, ...rest } = options;
    const body = Array.isArray(keys) ? { keys } : keys;
    return this.#http.request<OKResponse>("POST", `${this.#basePath}/keyboard/press`, {
      ...rest,
      query: { screen_id: screenId },
      body,
    });
  }

  down(
    keys: ComputerPressRequest | string[],
    options: ComputerScreenOptions = {},
  ): Promise<OKResponse> {
    const { screenId, ...rest } = options;
    const body = Array.isArray(keys) ? { keys } : keys;
    return this.#http.request<OKResponse>("POST", `${this.#basePath}/keyboard/down`, {
      ...rest,
      query: { screen_id: screenId },
      body,
    });
  }

  up(
    keys: ComputerPressRequest | string[],
    options: ComputerScreenOptions = {},
  ): Promise<OKResponse> {
    const { screenId, ...rest } = options;
    const body = Array.isArray(keys) ? { keys } : keys;
    return this.#http.request<OKResponse>("POST", `${this.#basePath}/keyboard/up`, {
      ...rest,
      query: { screen_id: screenId },
      body,
    });
  }
}

/** Window operations for a sandbox desktop. Reached via `sandbox.computer.windows`. */
export class SandboxComputerWindows {
  readonly #http: CreateosSandboxHttp;
  readonly #basePath: string;

  constructor(http: CreateosSandboxHttp, basePath: string) {
    this.#http = http;
    this.#basePath = basePath;
  }

  list(options: ComputerListWindowsOptions = {}): Promise<ComputerWindow[]> {
    const { screenId, application, ...rest } = options;
    return this.#http.request<ComputerWindow[]>("GET", `${this.#basePath}/windows`, {
      ...rest,
      query: { screen_id: screenId, application },
    });
  }

  current(options: ComputerScreenOptions = {}): Promise<ComputerWindow> {
    const { screenId, ...rest } = options;
    return this.#http.request<ComputerWindow>("GET", `${this.#basePath}/windows/current`, {
      ...rest,
      query: { screen_id: screenId },
    });
  }

  get(windowId: string, options: ComputerScreenOptions = {}): Promise<ComputerWindow> {
    const { screenId, ...rest } = options;
    return this.#http.request<ComputerWindow>(
      "GET",
      `${this.#basePath}/windows/${encodePath(windowId)}`,
      { ...rest, query: { screen_id: screenId } },
    );
  }

  geometry(windowId: string, options: ComputerScreenOptions = {}): Promise<ComputerWindowGeometry> {
    const { screenId, ...rest } = options;
    return this.#http.request<ComputerWindowGeometry>(
      "GET",
      `${this.#basePath}/windows/${encodePath(windowId)}/geometry`,
      { ...rest, query: { screen_id: screenId } },
    );
  }

  focus(windowId: string, options: ComputerScreenOptions = {}): Promise<OKResponse> {
    return this.#windowAction("focus", windowId, options);
  }

  move(
    windowId: string,
    request: ComputerWindowMoveRequest,
    options: ComputerScreenOptions = {},
  ): Promise<OKResponse> {
    return this.#windowAction("move", windowId, options, request);
  }

  resize(
    windowId: string,
    request: ComputerWindowResizeRequest,
    options: ComputerScreenOptions = {},
  ): Promise<OKResponse> {
    return this.#windowAction("resize", windowId, options, request);
  }

  maximize(windowId: string, options: ComputerScreenOptions = {}): Promise<OKResponse> {
    return this.#windowAction("maximize", windowId, options);
  }

  minimize(windowId: string, options: ComputerScreenOptions = {}): Promise<OKResponse> {
    return this.#windowAction("minimize", windowId, options);
  }

  restore(windowId: string, options: ComputerScreenOptions = {}): Promise<OKResponse> {
    return this.#windowAction("restore", windowId, options);
  }

  close(windowId: string, options: ComputerScreenOptions = {}): Promise<OKResponse> {
    const { screenId, ...rest } = options;
    return this.#http.request<OKResponse>(
      "DELETE",
      `${this.#basePath}/windows/${encodePath(windowId)}`,
      { ...rest, query: { screen_id: screenId } },
    );
  }

  #windowAction(
    action: string,
    windowId: string,
    options: ComputerScreenOptions,
    body?: unknown,
  ): Promise<OKResponse> {
    const { screenId, ...rest } = options;
    return this.#http.request<OKResponse>(
      "POST",
      `${this.#basePath}/windows/${encodePath(windowId)}/${action}`,
      { ...rest, query: { screen_id: screenId }, body },
    );
  }
}

/** Screen and noVNC operations. Reached via `sandbox.computer.screens`. */
export class SandboxComputerScreens {
  readonly #http: CreateosSandboxHttp;
  readonly #basePath: string;

  constructor(http: CreateosSandboxHttp, basePath: string) {
    this.#http = http;
    this.#basePath = basePath;
  }

  list(options: RequestOptions = {}): Promise<ComputerScreen[]> {
    return this.#http.request<ComputerScreen[]>("GET", `${this.#basePath}/screens`, options);
  }

  create(
    request: ComputerCreateScreenRequest = {},
    options: RequestOptions = {},
  ): Promise<ComputerScreen> {
    return this.#http.request<ComputerScreen>("POST", `${this.#basePath}/screens`, {
      ...options,
      body: request,
    });
  }

  get(screenId: ComputerScreenId | string, options: RequestOptions = {}): Promise<ComputerScreen> {
    return this.#http.request<ComputerScreen>(
      "GET",
      `${this.#basePath}/screens/${encodePath(screenId)}`,
      options,
    );
  }

  connect(
    screenId: ComputerScreenId | string,
    options: RequestOptions = {},
  ): Promise<ComputerScreenConnection> {
    return this.#http.request<ComputerScreenConnection>(
      "GET",
      `${this.#basePath}/screens/${encodePath(screenId)}/connect`,
      options,
    );
  }

  resize(
    screenId: ComputerScreenId | string,
    request: Required<ComputerCreateScreenRequest>,
    options: RequestOptions = {},
  ): Promise<ComputerScreen> {
    return this.#http.request<ComputerScreen>(
      "POST",
      `${this.#basePath}/screens/${encodePath(screenId)}/resize`,
      { ...options, body: request },
    );
  }

  delete(screenId: ComputerScreenId | string, options: RequestOptions = {}): Promise<OKResponse> {
    return this.#http.request<OKResponse>(
      "DELETE",
      `${this.#basePath}/screens/${encodePath(screenId)}`,
      options,
    );
  }
}

/**
 * Desktop computer-use operations scoped to one sandbox. Requires a desktop
 * rootfs such as `desktop:1`. Reached via `sandbox.computer`.
 */
export class SandboxComputer {
  readonly mouse: SandboxComputerMouse;
  readonly keyboard: SandboxComputerKeyboard;
  readonly windows: SandboxComputerWindows;
  readonly screens: SandboxComputerScreens;

  readonly #http: CreateosSandboxHttp;
  readonly #sandboxId: string;

  constructor(http: CreateosSandboxHttp, sandboxId: string) {
    this.#http = http;
    this.#sandboxId = sandboxId;
    const basePath = this.#path();
    this.mouse = new SandboxComputerMouse(http, basePath);
    this.keyboard = new SandboxComputerKeyboard(http, basePath);
    this.windows = new SandboxComputerWindows(http, basePath);
    this.screens = new SandboxComputerScreens(http, basePath);
  }

  #path(suffix = ""): string {
    return `/v1/sandboxes/${encodePath(this.#sandboxId)}/computer${suffix}`;
  }

  /** Captures a desktop screen, window, or rectangular region as PNG bytes. */
  async screenshot(options: ComputerScreenshotOptions = {}): Promise<ArrayBuffer> {
    const { screenId, windowId, x, y, width, height, ...rest } = options;
    const response = await this.#http.requestRaw("GET", this.#path("/screenshot"), {
      ...rest,
      query: { screen_id: screenId, window_id: windowId, x, y, width, height },
    });
    if (!response.ok) {
      await this.#http.throwForResponse(response, "GET", this.#path("/screenshot"));
    }
    return response.arrayBuffer();
  }

  /** Returns the active screen dimensions. */
  screen(options: ComputerScreenOptions = {}): Promise<ComputerScreenGeometry> {
    const { screenId, ...rest } = options;
    return this.#http.request<ComputerScreenGeometry>("GET", this.#path("/screen"), {
      ...rest,
      query: { screen_id: screenId },
    });
  }

  /** Returns the current cursor coordinates. */
  cursor(options: ComputerScreenOptions = {}): Promise<ComputerPoint> {
    const { screenId, ...rest } = options;
    return this.#http.request<ComputerPoint>("GET", this.#path("/cursor"), {
      ...rest,
      query: { screen_id: screenId },
    });
  }

  /** Reads the desktop clipboard. */
  clipboard(options: ComputerScreenOptions = {}): Promise<ComputerClipboard> {
    const { screenId, ...rest } = options;
    return this.#http.request<ComputerClipboard>("GET", this.#path("/clipboard"), {
      ...rest,
      query: { screen_id: screenId },
    });
  }

  /** Replaces the desktop clipboard text. */
  setClipboard(
    text: string | ComputerClipboard,
    options: ComputerScreenOptions = {},
  ): Promise<OKResponse> {
    const { screenId, ...rest } = options;
    const body = typeof text === "string" ? { text } : text;
    return this.#http.request<OKResponse>("PUT", this.#path("/clipboard"), {
      ...rest,
      query: { screen_id: screenId },
      body,
    });
  }

  /** Opens a URL or desktop target. */
  open(
    target: string | ComputerOpenRequest,
    options: ComputerScreenOptions = {},
  ): Promise<OKResponse> {
    const { screenId, ...rest } = options;
    const body = typeof target === "string" ? { target } : target;
    return this.#http.request<OKResponse>("POST", this.#path("/open"), {
      ...rest,
      query: { screen_id: screenId },
      body,
    });
  }

  /** Launches an installed desktop application. */
  launch(request: ComputerLaunchRequest, options: ComputerScreenOptions = {}): Promise<OKResponse> {
    const { screenId, ...rest } = options;
    return this.#http.request<OKResponse>("POST", this.#path("/launch"), {
      ...rest,
      query: { screen_id: screenId },
      body: request,
    });
  }
}

/**
 * A stateful handle to one sandbox, returned by the `CreateosSandboxClient` factory
 * methods. Owns a sandbox id and exposes lifecycle (pause / resume / fork /
 * destroy), command execution, file transfer (`files`), egress / bandwidth,
 * network and disk operations, and the `waitUntil*` pollers. Mutating calls
 * refresh the cached projection in place; read it via `data` or the
 * `id` / `status` / `ip` / `name` getters.
 *
 * Every method that reaches the control plane also throws {@link CreateosSandboxServerError}
 * on a 5xx response and {@link CreateosSandboxConnectionError} on network failure; per-method
 * `@throws` tags list only the conditions specific to that call.
 *
 * @example
 * const sandbox = await box.createSandbox({ shape: "s-1vcpu-256mb", rootfs: "devbox:1" });
 * const out = await sandbox.runCommand("uname", ["-a"]);
 * await sandbox.destroy();
 */
export class Sandbox {
  /** File transfer namespace. */
  readonly files: SandboxFiles;
  /** Managed process and PTY namespace. */
  readonly processes: SandboxProcesses;
  /** Desktop computer-use namespace. */
  readonly computer: SandboxComputer;
  /** Checkpoint namespace. */
  readonly checkpoints: SandboxCheckpoints;

  readonly #http: CreateosSandboxHttp;
  #data: SandboxView;

  constructor(
    http: CreateosSandboxHttp,
    view: SandboxView,
    readonly workdir?: string,
  ) {
    this.#http = http;
    this.#data = view;
    this.files = new SandboxFiles(http, view.id);
    this.processes = new SandboxProcesses(http, view.id, workdir);
    this.computer = new SandboxComputer(http, view.id);
    this.checkpoints = new SandboxCheckpoints(http, view.id);
  }

  /**
   * Returns a separate handle for this sandbox authenticated by its delegated
   * access token. The original handle retains the owner's credential.
   * The server permits runtime operations on the delegated handle, but rejects
   * token management and account-level operations.
   */
  withAccessToken(token: string): Sandbox {
    const apiKey = token.trim();
    if (!apiKey) {
      throw new CreateosSandboxError("Sandbox access token must not be empty.");
    }
    return new Sandbox(this.#http.withApiKey(apiKey), { ...this.#data }, this.workdir);
  }

  /** Creates a delegated access token. The plaintext token is returned only once. */
  createAccessToken(options: RequestOptions = {}): Promise<SandboxAccessTokenCreateResponse> {
    return this.#http.request<SandboxAccessTokenCreateResponse>(
      "POST",
      this.#path("/access-token"),
      options,
    );
  }

  /** Inspects the delegated token without revealing its plaintext value. */
  getAccessToken(options: RequestOptions = {}): Promise<SandboxAccessTokenMetadata> {
    return this.#http.request<SandboxAccessTokenMetadata>(
      "GET",
      this.#path("/access-token"),
      options,
    );
  }

  /** Replaces the delegated token and returns its new plaintext value once. */
  rotateAccessToken(options: RequestOptions = {}): Promise<SandboxAccessTokenCreateResponse> {
    return this.#http.request<SandboxAccessTokenCreateResponse>(
      "POST",
      this.#path("/access-token/rotate"),
      options,
    );
  }

  /** Disables the delegated token. Succeeds when no token exists. */
  disableAccessToken(options: RequestOptions = {}): Promise<SandboxAccessTokenMetadata> {
    return this.#http.request<SandboxAccessTokenMetadata>(
      "DELETE",
      this.#path("/access-token"),
      options,
    );
  }

  // ── static factories ──────────────────────────────────────────────────

  /**
   * Creates a sandbox without first constructing an `CreateosSandboxClient`. Equivalent
   * to `new CreateosSandboxClient(clientOpts).createSandbox(request, createOpts)`.
   *
   * @throws {CreateosSandboxValidationError} when shape or rootfs are unknown.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the caller hits a quota.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout or wait budget elapses.
   *
   * @example
   * import { Sandbox } from "createos-sandbox-sdk";
   * const sandbox = await Sandbox.create({
   *   shape: "s-1vcpu-256mb",
   *   rootfs: "devbox:1",
   * });
   * console.log(sandbox.id);
   */
  static async create(
    request: CreateSandboxRequest,
    options: CreateosSandboxClientOptions & CreateSandboxOptions = {},
  ): Promise<Sandbox> {
    const createOpts: CreateSandboxOptions = pickRequestOpts(options);
    return createClient(options).createSandbox(request, createOpts);
  }

  /**
   * Connects to an existing sandbox by id without first constructing an
   * `CreateosSandboxClient`. Equivalent to `new CreateosSandboxClient(clientOpts).getSandbox(id, opts)`.
   *
   * @throws {CreateosSandboxNotFoundError} when no sandbox with that id exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * import { Sandbox } from "createos-sandbox-sdk";
   * const sandbox = await Sandbox.connect("sb_01h…");
   * console.log(sandbox.status);
   */
  static async connect(
    id: string,
    options: CreateosSandboxClientOptions & RequestOptions = {},
  ): Promise<Sandbox> {
    return createClient(options).getSandbox(id, pickRequestOpts(options));
  }

  get id(): string {
    return this.#data.id;
  }

  get status(): SandboxStatus {
    return this.#data.status;
  }

  /** The VM's private IP, or `undefined` while the sandbox is still `creating`. */
  get ip(): string | undefined {
    return this.#data.ip;
  }

  get name(): string | undefined {
    return this.#data.name;
  }

  /**
   * The full, last-known sandbox projection. This returns the handle's live
   * internal object, not a copy — treat it as read-only. Mutating it corrupts
   * the cached state the getters and `waitUntil*` pollers read back.
   */
  get data(): SandboxView {
    return this.#data;
  }

  /**
   * Returns the last-known sandbox projection. Used by `JSON.stringify`.
   *
   * @example
   * console.log(JSON.stringify(sandbox));
   */
  toJSON(): SandboxView {
    return this.#data;
  }

  #path(suffix = ""): string {
    return `/v1/sandboxes/${encodePath(this.#data.id)}${suffix}`;
  }

  /**
   * Re-fetches the sandbox projection and updates this handle in place.
   *
   * @throws {CreateosSandboxNotFoundError} when the sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * await sandbox.refresh();
   * console.log(sandbox.status);
   */
  async refresh(options: RequestOptions = {}): Promise<this> {
    this.#data = await this.#http.request<SandboxView>("GET", this.#path(), options);
    return this;
  }

  // ── commands ──────────────────────────────────────────────────────────

  /**
   * Runs a command to completion and returns its buffered output.
   *
   * @throws {CreateosSandboxValidationError} when the command shape is rejected.
   * @throws {CreateosSandboxNotFoundError} when the sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * const out = await sandbox.runCommand("uname", ["-a"]);
   * console.log(out.result.stdout);
   */
  async runCommand(
    cmd: string,
    args: string[] = [],
    options: ExecOptions = {},
  ): Promise<ExecResponse> {
    const { stdin, env, cwd, ...requestOptions } = options;
    const command = commandInDirectory(cmd, args, cwd ?? this.workdir);
    return this.#http.request<ExecResponse>("POST", this.#path("/exec"), {
      ...requestOptions,
      body: { ...command, stdin, env },
    });
  }

  /**
   * Runs a command and yields a discriminated union of events as they
   * arrive. Switch on `event.type` to handle each kind — see
   * {@link ExecStreamEvent} for the payload shape.
   *
   * @throws {CreateosSandboxValidationError} when the command shape is rejected.
   * @throws {CreateosSandboxNotFoundError} when the sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * for await (const event of sandbox.streamCommand("tail", ["-f", "/var/log/syslog"])) {
   *   if (event.type === "stdout") process.stdout.write(event.data);
   *   if (event.type === "exit") console.log("exit:", event.exitCode);
   * }
   */
  async *streamCommand(
    cmd: string,
    args: string[] = [],
    options: ExecOptions = {},
  ): AsyncGenerator<ExecStreamEvent> {
    const { stdin, env, cwd, ...requestOptions } = options;
    const command = commandInDirectory(cmd, args, cwd ?? this.workdir);
    const frames = this.#http.stream<ExecStreamFrame>("POST", this.#path("/exec"), {
      ...requestOptions,
      query: { stream: true },
      body: { ...command, stdin, env, stream: true },
    });
    for await (const frame of frames) {
      if (frame.hb) {
        yield { type: "heartbeat" };
        continue;
      }
      if (frame.stdout !== undefined) yield { type: "stdout", data: frame.stdout };
      if (frame.stderr !== undefined) yield { type: "stderr", data: frame.stderr };
      if (frame.error !== undefined) yield { type: "error", message: frame.error };
      if (frame.exit_code !== undefined) yield { type: "exit", exitCode: frame.exit_code };
    }
  }

  /**
   * Runs a shell script inside the sandbox via `bash -lc` and returns its
   * buffered output, throwing if it exits non-zero. The throw-on-failure
   * counterpart to {@link Sandbox.runCommand}: use it when a non-zero exit
   * should abort the caller instead of being inspected by hand. The thrown
   * `CreateosSandboxError` carries the optional `label`, the exit code, the run duration
   * and the tail of stdout/stderr.
   *
   * @param script - Shell script passed to `bash -lc`; pipes, redirection,
   *   globbing and `&&` chains all work.
   * @param options - `label` tags the thrown error; any other
   *   {@link ExecOptions} (`timeoutMs`, `signal`, `headers`, `retry`,
   *   `stdin`, `env`) pass through to the underlying exec.
   *
   * @throws {CreateosSandboxError} when the command exits non-zero or the agent reports a
   *   start failure.
   * @throws {CreateosSandboxValidationError} when the command shape is rejected.
   * @throws {CreateosSandboxNotFoundError} when the sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * await sandbox.sh("apt-get update -qq && apt-get install -y curl", {
   *   label: "apt",
   *   timeoutMs: 300_000,
   * });
   * const { result } = await sandbox.sh("cat /etc/os-release");
   * console.log(result.stdout);
   */
  async sh(script: string, options: ExecOptions & { label?: string } = {}): Promise<ExecResponse> {
    const { label, ...execOptions } = options;
    const response = await this.runCommand("bash", ["-lc", script], execOptions);
    const { result, exec_ms } = response;
    if (result.exit_code !== 0 || result.error) {
      const tag = label ? `${label}: ` : "";
      const parts = [`${tag}command exited ${result.exit_code} after ${exec_ms}ms`];
      if (result.error) parts.push(`error: ${result.error}`);
      if (result.stdout) parts.push(`stdout: ${result.stdout.slice(-2000)}`);
      if (result.stderr) parts.push(`stderr: ${result.stderr.slice(-2000)}`);
      throw new CreateosSandboxError(parts.join("\n"));
    }
    return response;
  }

  // ── lifecycle ─────────────────────────────────────────────────────────

  /**
   * Snapshots the sandbox to storage. The handle is updated to the pausing/paused view.
   *
   * @throws {CreateosSandboxValidationError} when the sandbox is in an invalid state for pause.
   * @throws {CreateosSandboxNotFoundError} when the sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * await sandbox.pause();
   * await sandbox.waitUntilPaused();
   */
  async pause(options: RequestOptions = {}): Promise<this> {
    this.#data = await this.#http.request<SandboxView>("POST", this.#path("/pause"), options);
    return this;
  }

  /**
   * Restores a paused sandbox. The handle is updated to the resuming/running view.
   *
   * @throws {CreateosSandboxValidationError} when the sandbox is not in a resumable state.
   * @throws {CreateosSandboxNotFoundError} when the sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * await sandbox.resume();
   * await sandbox.waitUntilRunning();
   */
  async resume(options: RequestOptions = {}): Promise<this> {
    this.#data = await this.#http.request<SandboxView>("POST", this.#path("/resume"), options);
    return this;
  }

  /** Starts a reusable snapshot capture from this running sandbox. */
  createSnapshot(
    request: CreateSnapshotRequest,
    options: RequestOptions = {},
  ): Promise<SnapshotView> {
    return this.#http.request<SnapshotView>("POST", this.#path("/snapshots"), {
      ...options,
      body: request,
    });
  }

  /**
   * Clones a paused sandbox into a new independent sandbox.
   *
   * @throws {CreateosSandboxValidationError} when the source sandbox is not in a forkable state.
   * @throws {CreateosSandboxNotFoundError} when the source sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant or the caller hits a quota.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * await sandbox.pause();
   * const clone = await sandbox.fork();
   * console.log(clone.id);
   */
  async fork(request: ForkSandboxRequest = {}, options: RequestOptions = {}): Promise<Sandbox> {
    const view = await this.#http.request<SandboxView>("POST", this.#path("/fork"), {
      ...options,
      body: request,
    });
    return new Sandbox(this.#http, view, this.workdir);
  }

  /**
   * Destroys the sandbox. Async on the server: the call returns when the
   * row is in `destroying` (or `destroyed` if it was already terminal or
   * the host could reclaim it inline). Use `waitUntilDestroyed` to wait
   * for full reclamation.
   *
   * @throws {CreateosSandboxNotFoundError} when the sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * await sandbox.destroy();
   * await sandbox.waitUntilDestroyed();
   */
  async destroy(options: RequestOptions = {}): Promise<DestroyedResponse> {
    const result = await this.#http.request<DestroyedResponse>("DELETE", this.#path(), options);
    this.#data = { ...this.#data, status: result.status };
    return result;
  }

  /**
   * Grows the overlay disk to `diskMib`.
   *
   * @param diskMib - New disk size in MiB. Must exceed the current size.
   *
   * @throws {CreateosSandboxValidationError} when `diskMib` is invalid or below the current size.
   * @throws {CreateosSandboxNotFoundError} when the sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant or the caller hits a quota.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * await sandbox.resize(4096);
   */
  async resize(diskMib: number, options: RequestOptions = {}): Promise<ResizeSandboxResponse> {
    const result = await this.#http.request<ResizeSandboxResponse>("POST", this.#path("/resize"), {
      ...options,
      body: { disk_mib: diskMib },
    });
    this.#data = { ...this.#data, disk_mib: result.disk_mib };
    return result;
  }

  /**
   * Toggles HTTP ingress. The handle is updated to the patched view.
   *
   * @throws {CreateosSandboxValidationError} when the sandbox is in an invalid state for the patch.
   * @throws {CreateosSandboxNotFoundError} when the sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * await sandbox.setIngress(true);
   * console.log(sandbox.previewUrl(8080));
   */
  async setIngress(enabled: boolean, options: RequestOptions = {}): Promise<this> {
    // The PATCH returns the updated view, which carries (or omits)
    // `ingress_url_template` to match the new state — so re-enabling
    // repopulates the template and disabling clears it.
    this.#data = await this.#http.request<SandboxView>("PATCH", this.#path(), {
      ...options,
      body: { ingress_enabled: enabled },
    });
    return this;
  }

  /**
   * Merges user-defined labels into the sandbox's existing labels and updates
   * this handle from the patched server view.
   */
  async setLabels(labels: Record<string, string>, options: RequestOptions = {}): Promise<this> {
    this.#data = await this.#http.request<SandboxView>("PATCH", this.#path(), {
      ...options,
      body: { labels } satisfies PatchSandboxRequest,
    });
    return this;
  }

  /**
   * Sets or clears the idle auto-pause timeout. When set, the control plane
   * pauses the sandbox after `seconds` with no detected activity. Pass `null`
   * to disable. The handle is updated to the patched view.
   *
   * @param seconds - Idle timeout in seconds, 60–86400 (1 min – 24 h), or
   *   `null` to disable auto-pause.
   *
   * @throws {CreateosSandboxValidationError} when `seconds` is outside 60–86400.
   * @throws {CreateosSandboxNotFoundError} when the sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * await sandbox.setAutoPause(600); // pause after 10 min idle
   * await sandbox.setAutoPause(null); // disable
   */
  async setAutoPause(seconds: number | null, options: RequestOptions = {}): Promise<this> {
    const body: PatchSandboxRequest =
      seconds === null ? { disable_auto_pause: true } : { auto_pause_after_seconds: seconds };
    this.#data = await this.#http.request<SandboxView>("PATCH", this.#path(), {
      ...options,
      body,
    });
    return this;
  }

  /**
   * Adds OpenSSH public keys to this sandbox's authorized set. Keys already
   * present are de-duplicated server-side. Returns the total `ssh_pubkeys`
   * count after the add. Unlike `createSandbox({ ssh_pubkeys })`, this works
   * on a live sandbox.
   *
   * @throws {CreateosSandboxValidationError} when a key is not a valid OpenSSH public key.
   * @throws {CreateosSandboxNotFoundError} when the sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * const { count } = await sandbox.addSSHPubkeys([pubkey]);
   */
  addSSHPubkeys(keys: string[], options: RequestOptions = {}): Promise<AddSSHPubkeysResponse> {
    return this.#http.request<AddSSHPubkeysResponse>("POST", this.#path("/ssh-pubkeys"), {
      ...options,
      body: { keys },
    });
  }

  // ── waiters ───────────────────────────────────────────────────────────

  /**
   * Polls until the sandbox is `running`. Aborts on terminal failure states
   * including `destroying`/`destroyed` (a parallel destroy will never
   * resume into running).
   *
   * @throws {CreateosSandboxError} when the sandbox enters a terminal failure state.
   * @throws {CreateosSandboxNotFoundError} when the sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the wait budget elapses.
   *
   * @example
   * await sandbox.waitUntilRunning({ timeoutMs: 60_000 });
   */
  async waitUntilRunning(options: WaitOptions = {}): Promise<this> {
    await this.#waitFor(
      (s) => s === "running",
      ["error", "failed", "destroying", "destroyed"],
      options,
    );
    return this;
  }

  /**
   * Polls until the sandbox is `paused`. Aborts on terminal failure states
   * including `destroying`/`destroyed`.
   *
   * @throws {CreateosSandboxError} when the sandbox enters a terminal failure state.
   * @throws {CreateosSandboxNotFoundError} when the sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the wait budget elapses.
   *
   * @example
   * await sandbox.pause();
   * await sandbox.waitUntilPaused();
   */
  async waitUntilPaused(options: WaitOptions = {}): Promise<this> {
    await this.#waitFor(
      (s) => s === "paused",
      ["error", "failed", "destroying", "destroyed"],
      options,
    );
    return this;
  }

  /**
   * Polls until the sandbox is `destroyed`. `destroying` is an intermediate
   * step on the way to destroyed and must not abort the wait.
   *
   * @throws {CreateosSandboxError} when the sandbox enters a non-destroy terminal failure state.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the wait budget elapses.
   *
   * @example
   * await sandbox.destroy();
   * await sandbox.waitUntilDestroyed();
   */
  async waitUntilDestroyed(options: WaitOptions = {}): Promise<this> {
    await this.#waitFor((s) => s === "destroyed", ["error", "failed"], options);
    return this;
  }

  async #waitFor(
    done: (status: SandboxStatus) => boolean,
    badStates: SandboxStatus[],
    options: WaitOptions,
  ): Promise<void> {
    await pollUntil<SandboxView>({
      poll: async () => {
        // Carry the caller's per-request options (headers, retry, timeout)
        // into every poll refresh, not just the abort signal.
        const refreshOptions: RequestOptions = { ...options.request };
        if (options.signal) {
          refreshOptions.signal = options.signal;
        }
        await this.refresh(refreshOptions);
        return this.#data;
      },
      done: (view) => done(view.status),
      failed: (view) =>
        badStates.includes(view.status)
          ? `Sandbox ${view.id} entered terminal state "${view.status}" while waiting.`
          : undefined,
      timeoutMs: options.timeoutMs ?? DEFAULT_WAIT_MS,
      signal: options.signal,
    });
  }

  // ── egress / bandwidth ────────────────────────────────────────────────

  /**
   * Returns the current egress allowlist and counters.
   *
   * @throws {CreateosSandboxNotFoundError} when the sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * const egress = await sandbox.getEgress();
   * console.log(egress.egress);
   */
  getEgress(options: RequestOptions = {}): Promise<EgressView> {
    return this.#http.request<EgressView>("GET", this.#path("/egress"), options);
  }

  /**
   * Replaces the egress allowlist. `null` / empty = allow all.
   *
   * @param rules - `host:port` allow rules, or `null` / `[]` to allow all egress.
   *
   * @throws {CreateosSandboxValidationError} when a rule is malformed.
   * @throws {CreateosSandboxNotFoundError} when the sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * await sandbox.setEgress(["api.openai.com:443", "registry.npmjs.org:443"]);
   */
  setEgress(rules: string[] | null, options: RequestOptions = {}): Promise<EgressView> {
    return this.#http.request<EgressView>("PUT", this.#path("/egress"), {
      ...options,
      body: { egress: rules },
    });
  }

  /**
   * Returns the current bandwidth quota and usage.
   *
   * @throws {CreateosSandboxNotFoundError} when the sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * const bw = await sandbox.getBandwidth();
   * console.log(bw.used_bytes, bw.quota_bytes);
   */
  getBandwidth(options: RequestOptions = {}): Promise<BandwidthView> {
    return this.#http.request<BandwidthView>("GET", this.#path("/bandwidth"), options);
  }

  /**
   * Tops up the bandwidth quota by `addBytes`.
   *
   * @param addBytes - Bytes to add to the quota.
   *
   * @throws {CreateosSandboxValidationError} when `addBytes` is invalid.
   * @throws {CreateosSandboxNotFoundError} when the sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant or the caller hits a quota.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * await sandbox.rechargeBandwidth(10 * 1024 * 1024 * 1024); // +10 GiB
   */
  rechargeBandwidth(addBytes: number, options: RequestOptions = {}): Promise<BandwidthView> {
    return this.#http.request<BandwidthView>("POST", this.#path("/bandwidth/recharge"), {
      ...options,
      body: { add_bytes: addBytes },
    });
  }

  // ── networks ──────────────────────────────────────────────────────────

  /**
   * Attaches this sandbox to an overlay network.
   *
   * @throws {CreateosSandboxValidationError} when the sandbox is in an invalid state.
   * @throws {CreateosSandboxNotFoundError} when the sandbox or network does not exist.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the network belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * await sandbox.attachNetwork("net_01h…");
   */
  attachNetwork(networkId: string, options: RequestOptions = {}): Promise<OKResponse> {
    return this.#http.request<OKResponse>("POST", this.#path("/networks"), {
      ...options,
      body: { id: networkId },
    });
  }

  /**
   * Detaches this sandbox from an overlay network.
   *
   * @throws {CreateosSandboxNotFoundError} when the sandbox or attachment does not exist.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the network belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * await sandbox.detachNetwork("net_01h…");
   */
  detachNetwork(networkId: string, options: RequestOptions = {}): Promise<OKResponse> {
    return this.#http.request<OKResponse>(
      "DELETE",
      this.#path(`/networks/${encodePath(networkId)}`),
      options,
    );
  }

  // ── disks ─────────────────────────────────────────────────────────────

  /**
   * Lists disks attached to this sandbox with per-attachment mount status.
   *
   * @throws {CreateosSandboxNotFoundError} when the sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * const disks = await sandbox.listDisks();
   * for (const d of disks) console.log(d.disk_id, d.mount_path, d.mount_status);
   */
  listDisks(options: RequestOptions = {}): Promise<SandboxDiskView[]> {
    return this.#http.fetchAllPages<SandboxDiskView>("GET", this.#path("/disks"), options, {
      legacyKey: "disks",
    });
  }

  /**
   * Streams disks attached to this sandbox, one page at a time, instead of
   * buffering the whole list like {@link listDisks}.
   *
   * @example
   * for await (const d of sandbox.iterateDisks()) console.log(d.disk_id);
   */
  iterateDisks(options: RequestOptions = {}): AsyncGenerator<SandboxDiskView> {
    return this.#http.iteratePages<SandboxDiskView>("GET", this.#path("/disks"), options, {
      legacyKey: "disks",
    });
  }

  /**
   * Live-attaches a registered disk into the running sandbox. The server
   * rejects with 409 if the sandbox is not `running` — paused sandboxes
   * pick up new mounts on resume via `CreateSandboxRequest.disks` at
   * create or fork time.
   *
   * @throws {CreateosSandboxValidationError} when the sandbox is not running or the mount path collides.
   * @throws {CreateosSandboxNotFoundError} when the sandbox or disk no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the disk belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * await sandbox.attachDisk({
   *   diskId: "shared-data",
   *   mountPath: "/mnt/data",
   * });
   */
  attachDisk(opts: AttachDiskOptions, options: RequestOptions = {}): Promise<OKResponse> {
    const body: { disk_id: string; mount_path: string; sub_path?: string } = {
      disk_id: opts.diskId,
      mount_path: opts.mountPath,
    };
    if (opts.subPath !== undefined) body.sub_path = opts.subPath;
    return this.#http.request<OKResponse>("POST", this.#path("/disks"), {
      ...options,
      body,
    });
  }

  /**
   * Detaches a disk from this sandbox. `mountPath` is required because the
   * same disk may be mounted at multiple paths — the composite key is
   * (sandbox, disk, mountPath). Bucket contents are untouched.
   *
   * @throws {CreateosSandboxValidationError} when the sandbox is in an invalid state for detach.
   * @throws {CreateosSandboxNotFoundError} when the sandbox, disk, or attachment does not exist.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the disk belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the per-request timeout elapses.
   *
   * @example
   * await sandbox.detachDisk({
   *   diskId: "shared-data",
   *   mountPath: "/mnt/data",
   * });
   */
  detachDisk(opts: DetachDiskOptions, options: RequestOptions = {}): Promise<DiskDetachedResponse> {
    return this.#http.request<DiskDetachedResponse>(
      "DELETE",
      this.#path(`/disks/${encodePath(opts.diskId)}`),
      { ...options, query: { mount_path: opts.mountPath } },
    );
  }

  // ── port readiness ────────────────────────────────────────────────────

  /**
   * Polls a TCP port from inside the sandbox until something is listening,
   * using `bash`'s `/dev/tcp` shim. Requires `bash` and GNU `timeout` in
   * the rootfs (both are present in the createos-sandbox default rootfs).
   *
   * Resolves to `this` once the port accepts a connection; throws
   * `CreateosSandboxTimeoutError` if the port is still closed when the budget runs out.
   *
   * @throws {CreateosSandboxError} when `port` or `host` are invalid.
   * @throws {CreateosSandboxNotFoundError} when the sandbox no longer exists.
   * @throws {CreateosSandboxAuthError} when the API key is missing or revoked.
   * @throws {CreateosSandboxPermissionError} when the sandbox belongs to another tenant.
   * @throws {CreateosSandboxTimeoutError} when the wait budget elapses without the port opening.
   *
   * @example
   * await sandbox.runCommand("sh", ["-c", "python3 -m http.server 8080 &"]);
   * await sandbox.waitForPortReady(8080, { timeoutMs: 10_000 });
   */
  async waitForPortReady(
    port: number,
    options: WaitOptions & { intervalMs?: number; host?: string } = {},
  ): Promise<this> {
    assertValidPort(port);
    const host = options.host ?? "127.0.0.1";
    if (!PORT_READY_HOST_RE.test(host)) {
      throw new CreateosSandboxError(
        `Invalid host: ${JSON.stringify(host)}. Must be an IPv4/IPv6 literal or DNS hostname.`,
      );
    }
    const intervalMs = options.intervalMs ?? DEFAULT_PORT_READY_INTERVAL_MS;
    const budgetMs = options.timeoutMs ?? DEFAULT_PORT_READY_TIMEOUT_MS;
    const timeoutSec = Math.max(1, Math.ceil(budgetMs / 1000));
    const sleepSec = (Math.max(50, intervalMs) / 1000).toFixed(3);
    const script = `timeout ${timeoutSec} bash -c 'until (echo > /dev/tcp/${host}/${port}) 2>/dev/null; do sleep ${sleepSec}; done'`;
    const execOptions: ExecOptions = {
      ...options.request,
      timeoutMs: budgetMs + PORT_READY_BUFFER_MS,
    };
    if (options.signal) {
      execOptions.signal = options.signal;
    }
    const result = await this.runCommand("bash", ["-c", script], execOptions);
    if (result.result.exit_code !== 0) {
      throw new CreateosSandboxTimeoutError(
        `Port ${port} did not become ready on sandbox ${this.id} within ${timeoutSec}s.`,
      );
    }
    return this;
  }

  // ── ingress ───────────────────────────────────────────────────────────

  /**
   * Builds the public ingress URL for a port. Only available when the
   * sandbox was created with `ingress_enabled: true`.
   *
   * @param port - The in-guest port to route to.
   * @param options - `scheme` overrides the URL scheme; defaults to `https`.
   *   Pass `"http"` when the ingress TLS certificate is not yet provisioned
   *   for the sandbox's hostname.
   *
   * @throws {CreateosSandboxError} when `port` is invalid or ingress is not enabled
   *   for this sandbox.
   *
   * @example
   * const url = sandbox.previewUrl(8080);
   * console.log(url);
   * // TLS cert may lag on a fresh ingress hostname — force http:
   * const plain = sandbox.previewUrl(8080, { scheme: "http" });
   */
  previewUrl(port: number, options: { scheme?: "http" | "https" } = {}): string {
    assertValidPort(port);
    // Guard on current ingress state, not just the template — a handle whose
    // ingress was disabled must not hand back a dead URL.
    const template = this.#data.ingress_url_template;
    if (!this.#data.ingress_enabled || !template) {
      throw new CreateosSandboxError(
        "No ingress URL is available. Create the sandbox with ingress_enabled: true.",
      );
    }
    const url = template.replace("<port>", String(port));
    return options.scheme === "http" ? url.replace(/^https:/, "http:") : url;
  }
}

// `Sandbox.create()` / `connect()` take a single flat option bag for one-line
// ergonomics (no separate client to construct). The WHOLE bag configures the
// implicit client — so `hooks`, `userAgent`, `apiKey`, etc. all flow through —
// while `headers`, `timeoutMs` and `retry` are ALSO applied to the
// create/connect request itself, riding along via the picked RequestOptions.
// For finer control of the two layers independently, construct
// `new CreateosSandboxClient(clientOpts)` and call `.createSandbox(request, requestOpts)`.
function pickRequestOpts(options: RequestOptions): RequestOptions {
  const requestOpts: RequestOptions = {};
  if (options.signal !== undefined) requestOpts.signal = options.signal;
  if (options.headers !== undefined) requestOpts.headers = options.headers;
  if (options.timeoutMs !== undefined) requestOpts.timeoutMs = options.timeoutMs;
  if (options.retry !== undefined) requestOpts.retry = options.retry;
  return requestOpts;
}
