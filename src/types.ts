// Wire types for the createos-sandbox control plane API.
//
// Every shape here mirrors the Go control-plane response/request structs
// (internal/api/types). Fields use the server's snake_case names so the
// JSON parses without translation.

// ── JSend envelope ──────────────────────────────────────────────────────

/** JSend `success` envelope: the request succeeded and `data` is the payload. */
export interface SuccessEnvelope<T> {
  status: "success";
  data: T;
}

/** JSend `fail` envelope: the request was rejected for a client-side reason (validation). */
export interface FailEnvelope {
  status: "fail";
  /** Usually a field-keyed object; the control plane sometimes sends a plain string. */
  data: Record<string, unknown> | string;
}

/** JSend `error` envelope: the server hit an internal error processing the request. */
export interface ErrorEnvelope {
  status: "error";
  message: string;
  code: number;
}

/** The three JSend envelope shapes the control plane returns. */
export type JSendEnvelope<T> = SuccessEnvelope<T> | FailEnvelope | ErrorEnvelope;

// ── Client configuration ────────────────────────────────────────────────

/** Exponential-backoff retry policy. Omit a field to keep its default. */
export interface RetryOptions {
  /** Extra attempts after the first. Default 2 (3 attempts total). */
  maxRetries?: number;
  /** Base backoff delay in ms. Default 500. */
  baseDelayMs?: number;
  /** Backoff ceiling in ms. Default 30000. */
  maxDelayMs?: number;
}

// ── Observability hooks ─────────────────────────────────────────────────

/** Reason a request is being retried. */
export type RetryReason = "network" | "status" | "rate-limit";

/** Context delivered to {@link ClientHooks.onRequest}. */
export interface RequestHookContext {
  /** URL with userinfo stripped and sensitive query params redacted. */
  url: string;
  /** Uppercase HTTP method. */
  method: string;
  /** Outgoing headers with credentials replaced by `"redacted"`. */
  headers: Record<string, string>;
  /** 1 for the first try, 2+ for retries. */
  attempt: number;
}

/** Context delivered to {@link ClientHooks.onResponse}. */
export interface ResponseHookContext extends RequestHookContext {
  /** HTTP status code returned by the server. */
  status: number;
  /** Elapsed time for the fetch call, in milliseconds. */
  durationMs: number;
  /** Server-supplied request id, when present. */
  requestId?: string | undefined;
}

/**
 * Context delivered to {@link ClientHooks.onRetry}.
 *
 * `status` and `requestId` are undefined when the retry was triggered by a
 * network error (`reason: "network"`) — no response was received.
 */
export interface RetryHookContext extends Omit<ResponseHookContext, "status"> {
  /** HTTP status that triggered the retry, or undefined for network errors. */
  status?: number | undefined;
  /** Why the SDK is retrying this request. */
  reason: RetryReason;
  /** Milliseconds the SDK will sleep before the next attempt. */
  delayMs: number;
}

/**
 * Optional lifecycle hooks for plugging in observability without pulling
 * runtime dependencies. Every payload is pre-redacted — credentials in
 * headers and query params never reach a hook. A throw inside a hook is
 * swallowed so a misbehaving observer cannot crash a real request.
 *
 * Hooks are awaited in the request path so a returned promise orders the
 * trace deterministically against the request it describes; an async hook
 * therefore adds its own latency to the call. Keep hook work cheap, or
 * dispatch slow work without returning the promise.
 */
export interface ClientHooks {
  onRequest?: (ctx: RequestHookContext) => void | Promise<void>;
  onResponse?: (ctx: ResponseHookContext) => void | Promise<void>;
  onRetry?: (ctx: RetryHookContext) => void | Promise<void>;
}

/** Construction options for {@link CreateosSandboxClient}. All fields are optional. */
export interface CreateosSandboxClientOptions {
  /** createos-sandbox API key sent as X-Api-Key. Falls back to the CREATEOS_SANDBOX_API_KEY env var. */
  apiKey?: string;
  /** Auth headers used instead of an API key, e.g. your app's session token. */
  authHeaders?: HeadersInit;
  /** Control-plane base URL. Required; falls back to the CREATEOS_SANDBOX_BASE_URL env var. */
  baseUrl?: string;
  /** Custom fetch implementation. Defaults to globalThis.fetch. */
  fetch?: typeof fetch;
  /** Headers merged into every request. */
  headers?: HeadersInit;
  /** Per-request timeout in ms. Default 60000. 0 disables it. */
  timeoutMs?: number;
  /** Retry policy, or false to disable retries entirely. */
  retry?: RetryOptions | false;
  /** Overrides the User-Agent header. */
  userAgent?: string;
  /** Lifecycle hooks for zero-dep observability. Payloads are pre-redacted. */
  hooks?: ClientHooks;
}

/** Per-call overrides accepted by every SDK method. */
export interface RequestOptions {
  /** Abort signal to cancel the request (and any in-flight retry backoff). */
  signal?: AbortSignal;
  /** Headers merged into this request, overriding the client defaults. */
  headers?: HeadersInit;
  /** Per-request timeout in ms, overriding the client default. 0 disables it. */
  timeoutMs?: number;
  /** Retry policy for this request, or false to disable retries. Overrides the client default. */
  retry?: RetryOptions | false;
}

// ── Shape / rootfs catalog ──────────────────────────────────────────────

/** A sandbox sizing preset (vCPU / RAM / disk). Returned by `listShapes()`. */
export interface Shape {
  /** Shape id passed as `CreateSandboxRequest.shape`, e.g. `s-1vcpu-256mb`. */
  id: string;
  /** Virtual CPU count. */
  vcpu: number;
  /** Memory in MiB. */
  mem_mib: number;
  /** Default overlay disk size in MiB when the create request omits `disk_mib`. */
  default_disk_mib: number;
  /** cgroup v2 cpu.max quota as a percent of one CPU (`omitempty`; absent =
   *  unlimited). 25 = 0.25 vCPU, 50 = 0.5 vCPU. */
  cpu_quota_pct?: number;
}

/** Metadata for one built-in rootfs image in the catalog. */
export interface RootfsEntry {
  name: string;
  description?: string;
  deprecated?: boolean;
  /** Recommended replacement when this image is deprecated. */
  successor?: string;
}

/** The built-in rootfs catalog. Returned by `listRootfs()`. */
export interface RootfsData {
  /** Available rootfs catalog names usable as `CreateSandboxRequest.rootfs`. */
  rootfs: string[];
  /** Name used when a create request omits `rootfs`. */
  default: string;
  /** Rich per-rootfs metadata; absent when the catalog is empty. */
  entries?: RootfsEntry[];
}

// ── Hosts ───────────────────────────────────────────────────────────────

/** Scheduling state of a worker host: accepting work, winding down, or gone. */
export type HostStatus = "active" | "draining" | "dead";

/** A worker host visible to the caller. Returned by `listHosts()`. */
export interface HostPublic {
  id: string;
  status: HostStatus;
  /** Schedulable memory currently free on the host, in MiB. */
  free_mib: number;
  /** Number of sandboxes currently placed on the host. */
  vm_count: number;
  /** Rootfs images cached on the host. Absent (`omitempty`) when none. */
  rootfses?: string[];
}

// ── Sandbox lifecycle ───────────────────────────────────────────────────

/** References an overlay network by id in `CreateSandboxRequest.networks`. */
export interface NetworkEntry {
  id: string;
}

/** Git repository cloned by the SDK into `/workspace/repo` after creation. */
export interface GitSource {
  /** Source kind. */
  type: "git";
  /** HTTPS clone URL without credentials, query parameters, or fragments. */
  url: string;
  /** HTTP username. Defaults to `x-access-token` when password is supplied. */
  username?: string;
  /** Token or password, passed only through the clone command's stdin. */
  password?: string;
  /** Branch, tag, or full commit ID. Explicit revisions check out detached HEAD. */
  revision?: string;
  /** Shallow history depth. Defaults to 1; must be a positive 32-bit integer. */
  depth?: number;
}

/** Archive extracted by the SDK into `/workspace/repo` before creation returns. */
export interface ArchiveSource {
  type: "archive";
  /** HTTPS TAR, tar.gz/tgz, or ZIP URL. Signed query parameters are supported. */
  url: string;
  /** Number of leading path components to remove (0–32). Defaults to zero. */
  stripComponents?: number;
}

/** SDK-only project initialization. */
export type SandboxSource = GitSource | ArchiveSource;

/** Sandbox settings plus optional SDK-only project initialization. */
export interface CreateSandboxRequest {
  /** SDK-only initialization. Git needs Git; archives need Python 3. Both need CA certificates. */
  source?: SandboxSource;
  /** Owned ready reusable snapshot to restore. Cannot be combined with `rootfs`. */
  snapshot_id?: string;
  /** Required for ordinary creates; optional for snapshot restores. */
  shape?: string;
  /** Rootfs catalog name or template id/name. Empty = host default. */
  rootfs?: string;
  /** User-facing VM name, unique per user. Empty = auto-generated. */
  name?: string;
  /** User-defined metadata for organizing and filtering sandboxes. */
  labels?: Record<string, string>;
  /** Absolute lifetime in whole minutes from first reaching running. Valid range: 2–1440.
   *  Activity and pause/resume do not extend it. */
  timeout_minutes?: number;
  /** Request a best-effort SIGTERM warning to managed workloads during the final
   *  minute. Requires `timeout_minutes`. */
  sigterm_before_expiry?: boolean;
  /** Overlay networks to join at create time. */
  networks?: NetworkEntry[];
  /** Overlay disk size in MiB. 0 = shape default. */
  disk_mib?: number;
  /** Egress allowlist. Empty / ["*"] = allow all. */
  egress?: string[];
  /** Env vars injected into every exec inside the VM. */
  envs?: Record<string, string>;
  /** OpenSSH public keys authorized for the SSH gateway. */
  ssh_pubkeys?: string[];
  /** Pin placement to a specific host id. Empty = scheduler picks. */
  host_id?: string;
  /** Scheduler placement labels (k8s NodeSelector semantics). */
  node_selector?: Record<string, string>;
  /** Opt the sandbox into HTTP ingress at create time. */
  ingress_enabled?: boolean;
  /** Disks to mount into the VM at boot. Each entry references a disk by
   *  id or name and an absolute mount path inside the guest. */
  disks?: DiskAttachment[];
  /** Pin the sandbox to a region. Omit to use the control plane's own
   *  configured region. When set it must equal the server's region —
   *  there is no cross-region routing today, and a mismatch is rejected. */
  region?: string;
  /** Idle auto-pause: pause the sandbox after this many seconds with no
   *  detected activity. Valid range 60–86400 (1 min – 24 h); the server
   *  rejects values outside it. Omit to disable. */
  auto_pause_after_seconds?: number;
}

/**
 * Result of `POST /v1/sandboxes`, returned before the SDK fetches the full
 * {@link SandboxView}. Records the resolved placement and boot timing.
 */
export interface CreateSandboxResponse {
  /** Reusable snapshot used to create this VM, when restored. */
  snapshot_id?: string;
  /** Absolute RFC 3339 expiry deadline when a lifetime was requested. */
  expires_at?: string;
  /** Whether the final-minute SIGTERM warning was requested. */
  sigterm_before_expiry?: boolean;
  id: string;
  name: string;
  labels?: Record<string, string>;
  /** The VM's private IP. */
  ip: string;
  shape: string;
  rootfs: string;
  vcpu: number;
  /** Memory in MiB. */
  mem_mib: number;
  /** Overlay disk size in MiB. */
  disk_mib: number;
  /** Wall-clock time to boot the VM, in milliseconds. */
  spawn_ms: number;
  /** Resolved egress allowlist. */
  egress: string[];
  /** Transferable byte quota. -1 = unmetered. */
  bandwidth_quota_bytes: number;
  /** Ingress URL template with a literal `<port>` placeholder. Set when ingress is on. */
  ingress_url_template?: string;
}

/** Lifecycle state of a sandbox. Transitional states (`pausing`, `resuming`,
 *  `forking`, `creating`, `destroying`) settle into a steady or terminal one. */
export type SandboxStatus =
  | "creating"
  | "running"
  | "pausing"
  | "paused"
  | "resuming"
  | "forking"
  | "error"
  | "destroying"
  | "destroyed"
  | "failed";

/**
 * The full server-side projection of a sandbox. Backs the `Sandbox` handle
 * and is returned by the get / list endpoints. Optional fields are omitted
 * by the server (`omitempty`) rather than sent as null.
 */
export interface SandboxView {
  /** Reusable snapshot used to create this VM, when restored. */
  snapshot_id?: string;
  /** Absolute RFC 3339 expiry deadline when a lifetime was requested. */
  expires_at?: string;
  /** Whether the final-minute SIGTERM warning was requested. */
  sigterm_before_expiry?: boolean;
  id: string;
  status: SandboxStatus;
  /** User-defined metadata attached to this sandbox. */
  labels?: Record<string, string>;
  /** The VM's private IP. Absent (`omitempty`) until the VM is assigned
   *  an address — omitted while the sandbox is still `creating`. */
  ip?: string;
  vcpu: number;
  /** Memory in MiB. */
  mem_mib: number;
  /** Overlay disk size in MiB. */
  disk_mib: number;
  /** RFC 3339 timestamp of when the row was created. */
  created_at: string;
  ingress_enabled: boolean;
  /** Ingress URL template with a literal `<port>` placeholder. Present when
   *  `ingress_enabled` and the control plane knows its public domain suffix.
   *  Same shape as {@link CreateSandboxResponse.ingress_url_template}. */
  ingress_url_template?: string;
  name?: string;
  /** RFC 3339 timestamp of when the VM last reached `running`. */
  running_at?: string;
  /** RFC 3339 timestamp of when the VM was destroyed. */
  destroyed_at?: string;
  /** Wall-clock boot time, in milliseconds. */
  spawn_ms?: number;
  shape?: string;
  rootfs?: string;
  region?: string;
  egress?: string[];
  /** Names of env vars stored on the sandbox. Values are never returned. */
  envs?: string[];
  ssh_pubkeys?: string[];
  /** Identity that created the sandbox. */
  created_by?: string;
  /** Inbound bytes observed (never enforced). */
  bandwidth_ingress_bytes?: number;
  /** RFC 3339 timestamp of the last pause. */
  paused_at?: string;
  /** RFC 3339 timestamp of the last resume. */
  last_resumed_at?: string;
  /** Source sandbox id when this sandbox was created via `fork`. */
  forked_from?: string;
  /** Idle auto-pause timeout in seconds. Absent when auto-pause is disabled. */
  auto_pause_after_seconds?: number;
}

/** State captured in a reusable snapshot. */
export type SnapshotType = "disk" | "full";

/** Lifecycle state of a reusable snapshot. */
export type SnapshotStatus = "creating" | "ready" | "failed" | "deleting";

/** Body of `POST /v1/sandboxes/:id/snapshots`. */
export interface CreateSnapshotRequest {
  type: SnapshotType;
  /** Optional non-unique display name. */
  name?: string;
}

/** Owned reusable sandbox snapshot. */
export interface SnapshotView {
  id: string;
  sandbox_id: string;
  name?: string;
  type: SnapshotType;
  status: SnapshotStatus;
  created_at: string;
  ready_at?: string;
  shape: string;
  vcpu: number;
  mem_mib: number;
  disk_mib: number;
  size_bytes: number;
}

/** Accepted reusable snapshot deletion. */
export interface SnapshotDeletedResponse {
  id: string;
  status: "deleting";
}

/** Body of `POST /v1/sandboxes/:id/checkpoints`. */
export interface CreateCheckpointRequest {
  /** Absolute eligible directory inside the running sandbox. */
  path: string;
  /** Optional non-unique display name. */
  name?: string;
}

/** Point-in-time checkpoint of one directory inside a sandbox. */
export interface Checkpoint {
  id: string;
  path: string;
  name?: string;
  parent_id?: string;
  created_at: string;
}

/** Result of restoring a checkpoint to its original path. */
export interface CheckpointRestoreResponse {
  checkpoint_id: string;
  path: string;
}

/** Returned only when a sandbox access token is created or rotated. Save the token now; it cannot be read later. */
export interface SandboxAccessTokenCreateResponse {
  token: string;
  enabled: boolean;
  created_at: string;
  /** RFC 3339 timestamp, present after rotation. */
  rotated_at?: string;
}

/** Token state without the plaintext credential. Disabled tokens omit the optional fields. */
export interface SandboxAccessTokenMetadata {
  enabled: boolean;
  token_hint?: string;
  created_at?: string;
  rotated_at?: string;
}

/** Filters for `listSandboxes()`. */
export interface ListSandboxesOptions extends RequestOptions {
  /** Cap the number of handles returned. Omit to fetch every page. */
  limit?: number;
  /** Filter to one lifecycle state. Omit to list every status. */
  status?: Extract<SandboxStatus, "running" | "creating" | "destroyed" | "failed">;
  /** Require every supplied label key/value pair to match. */
  labels?: Record<string, string>;
}

/** Optional overrides applied to a fork. Omitted fields inherit from the source. */
export interface ForkSandboxRequest {
  /** Keep the fork in `paused` instead of auto-resuming. */
  start_paused?: boolean;
  ssh_pubkeys?: string[];
  egress?: string[];
  ingress_enabled?: boolean;
  envs?: Record<string, string>;
  bandwidth_quota_bytes?: number;
}

/** Body of the sandbox PATCH endpoint. Omitted fields are left unchanged. */
export interface PatchSandboxRequest {
  /** Labels to merge into the sandbox's existing labels. */
  labels?: Record<string, string>;
  ingress_enabled?: boolean;
  /** Idle auto-pause timeout in seconds (60–86400). */
  auto_pause_after_seconds?: number;
  /** When true, clears the auto-pause timeout (disables auto-pause). The
   *  server needs a separate flag because omitting
   *  `auto_pause_after_seconds` means "leave unchanged", not "clear". */
  disable_auto_pause?: boolean;
}

/** Body of `Sandbox.addSSHPubkeys` — keys to add to a live sandbox. */
export interface AddSSHPubkeysRequest {
  /** OpenSSH-formatted public keys. Keys already present are de-duplicated. */
  keys: string[];
}

/** Result of `Sandbox.addSSHPubkeys`. */
export interface AddSSHPubkeysResponse {
  /** Total `ssh_pubkeys` on the sandbox after the add. */
  count: number;
}

/** Result of `Sandbox.destroy` — the row's status after the destroy call. */
export interface DestroyedResponse {
  /** Id of the sandbox accepted for destruction. */
  id: string;
  /** Status reached by the destroy call. `destroying` for an async
   *  reclaim; `destroyed` when the call was a no-op on an already
   *  terminal row or could be reclaimed inline (paused/error). */
  status: Extract<SandboxStatus, "destroying" | "destroyed">;
}

// ── Exec ────────────────────────────────────────────────────────────────

/** Body of `POST /v1/sandboxes/:id/exec`, sent by `runCommand` / `streamCommand`. */
export interface ExecRequest {
  /** Executable to run inside the guest. Not passed through a shell — wrap in
   *  `["bash", "-c", "…"]` for pipes, globbing or redirection. */
  cmd: string;
  /** Arguments passed to `cmd`. */
  args?: string[];
  /** Optional stdin passed to the process. Empty string means `/dev/null`. */
  stdin?: string;
  /** Per-command env overrides. Keys must be declared in sandbox `envs` at creation/fork time. */
  env?: Record<string, string>;
  /** Stream output as NDJSON frames instead of buffering. Set by `streamCommand`. */
  stream?: boolean;
}

/** Buffered output of a completed command. */
export interface ExecResult {
  /** Captured standard output. */
  stdout: string;
  /** Captured standard error. */
  stderr: string;
  /** Process exit code. 0 = success. */
  exit_code: number;
  /** Agent-level failure (the command could not be started). */
  error?: string;
}

/** Result of `Sandbox.runCommand`: the buffered output plus timing. */
export interface ExecResponse {
  result: ExecResult;
  /** Wall-clock time the command ran, in milliseconds. */
  exec_ms: number;
}

/**
 * Discriminated union yielded by {@link Sandbox.streamCommand}. Switch on
 * `type` to handle each kind of event — TypeScript narrows the payload.
 *
 * @example
 * ```ts
 * for await (const ev of sandbox.streamCommand("npm", ["install"])) {
 *   switch (ev.type) {
 *     case "stdout":    process.stdout.write(ev.data); break;
 *     case "stderr":    process.stderr.write(ev.data); break;
 *     case "exit":      console.log(`exit ${ev.exitCode}`); break;
 *     case "error":     console.error(ev.message); break;
 *     case "heartbeat": break;
 *   }
 * }
 * ```
 */
export type ExecStreamEvent =
  | { type: "stdout"; data: string }
  | { type: "stderr"; data: string }
  | { type: "exit"; exitCode: number }
  | { type: "error"; message: string }
  | { type: "heartbeat" };

/**
 * Raw NDJSON frame as emitted by the server. Exposed for advanced users
 * who want to bypass the {@link ExecStreamEvent} projection (e.g. log
 * forwarders that need the snake_case shape).
 */
export interface ExecStreamFrame {
  stdout?: string;
  stderr?: string;
  exit_code?: number;
  error?: string;
  /** Heartbeat marker emitted every 5s. */
  hb?: boolean;
}

/** Per-call options for `Sandbox.runCommand` / `Sandbox.streamCommand`. */
export interface ExecOptions extends RequestOptions {
  /** SDK-only absolute working directory; overrides the source handle default. */
  cwd?: string;
  /** Optional stdin passed to the process. Empty string means `/dev/null`. */
  stdin?: string;
  /** Per-command env overrides. Keys must be declared in sandbox `envs` at creation/fork time. */
  env?: Record<string, string>;
}

// ── Managed processes / PTYs ────────────────────────────────────────────

/** Managed process kind. Pipe processes preserve stdout/stderr separately; PTYs combine output. */
export type ManagedProcessKind = "process" | "pty";

/** Managed process lifecycle state. */
export type ManagedProcessState = "starting" | "running" | "terminating" | "exited" | "failed";

/** Signal accepted by the managed process API. */
export type ManagedProcessSignal =
  | "SIGHUP"
  | "SIGINT"
  | "SIGQUIT"
  | "SIGKILL"
  | "SIGTERM"
  | "SIGUSR1"
  | "SIGUSR2"
  | "SIGWINCH";

/** Terminal dimensions for PTY-backed processes. */
export interface PtySize {
  rows?: number;
  cols?: number;
}

/** Body of `POST /v1/sandboxes/:id/processes`. */
export interface ManagedProcessCreateRequest {
  /** Executable to run. Omit with `pty` to start the default shell. */
  cmd?: string;
  /** Arguments passed to `cmd`. */
  args?: string[];
  /** Working directory inside the sandbox. */
  cwd?: string;
  /** Per-process environment overrides allowed by the sandbox. */
  env?: Record<string, string>;
  /** Present to allocate a PTY instead of a pipe process. */
  pty?: PtySize;
}

/** Retained output window for a managed process. */
export interface ManagedProcessOutputWindow {
  oldest_seq: number;
  newest_seq: number;
  bytes: number;
}

/** Foreground command observed inside a PTY. */
export interface ManagedProcessForeground {
  pid?: number;
  cmd: string;
  args?: string[];
}

/** Managed process projection returned by process endpoints. */
export interface ManagedProcess {
  process_id: string;
  kind: ManagedProcessKind;
  pid: number;
  state: ManagedProcessState;
  leader_exited: boolean;
  tree_exited: boolean;
  created_at: string;
  finished_at?: string | null;
  exit_code?: number | null;
  signal?: string | null;
  cmd?: string;
  args?: string[];
  cwd?: string;
  foreground?: ManagedProcessForeground;
  output: ManagedProcessOutputWindow;
}

/** Result of listing managed processes in a sandbox. */
export interface ManagedProcessListResponse {
  processes: ManagedProcess[];
}

/** Raw NDJSON frame from managed process `/connect`. */
export type ManagedProcessConnectFrame =
  | { type: "data"; seq: number; stream: "stdout" | "stderr" | "pty"; data_base64: string }
  | { type: "exit"; exit_code?: number | null; signal?: string | null }
  | { type: "heartbeat" }
  | { type: "error"; error: string; oldest_available_seq?: number };

/** Decoded event yielded by `sandbox.processes.connect(...)`. */
export type ManagedProcessConnectEvent =
  | { type: "data"; seq: number; stream: "stdout" | "stderr" | "pty"; data: string }
  | { type: "exit"; exitCode?: number | null; signal?: string | null }
  | { type: "heartbeat" }
  | { type: "error"; message: string; oldestAvailableSeq?: number };

/** Receipt returned after writing process input. */
export interface ManagedProcessInputResponse {
  input_seq: number;
}

/** Body of `POST /processes/:id/input`. */
export interface ManagedProcessInputRequest {
  data_base64: string;
}

/** Body of `POST /processes/:id/signal`. */
export interface ManagedProcessSignalRequest {
  signal: ManagedProcessSignal;
}

/** Options for `sandbox.processes.connect`. */
export interface ManagedProcessConnectOptions extends RequestOptions {
  /** Replay only data events with sequence numbers greater than this value. */
  after?: number;
}

/** Options for `sandbox.processes.wait`. */
export interface ManagedProcessWaitOptions extends RequestOptions {
  /** `leader` waits for the top-level process; `tree` waits for the complete cgroup. */
  scope?: "leader" | "tree";
  /** Server-side long-poll timeout. Maximum is enforced by the control plane. */
  waitTimeoutMs?: number;
}

/** Options for `sandbox.processes.delete`. */
export interface ManagedProcessDeleteOptions extends RequestOptions {
  /** Milliseconds to wait after SIGTERM before killing the cgroup. */
  graceMs?: number;
}

// ── Computer / desktop ─────────────────────────────────────────────────

/** Screen id accepted by the computer-use API. */
export type ComputerScreenId = `screen-${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7}`;

/** Mouse button accepted by the computer-use API. */
export type ComputerMouseButton = "left" | "middle" | "right";

/** Cursor or mouse coordinate on a desktop screen. */
export interface ComputerPoint {
  x: number;
  y: number;
}

/** Width and height of a desktop screen. */
export interface ComputerScreenGeometry {
  width: number;
  height: number;
}

/** Options for reading desktop screen state scoped by screen id. */
export interface ComputerScreenOptions extends RequestOptions {
  screenId?: ComputerScreenId | string;
}

/** Options for capturing a screenshot. */
export interface ComputerScreenshotOptions extends ComputerScreenOptions {
  windowId?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

/** Mouse click request. `x` and `y` must be supplied together or both omitted. */
export interface ComputerClickRequest {
  button?: ComputerMouseButton;
  x?: number;
  y?: number;
  count?: number;
}

/** Mouse scroll request. */
export interface ComputerScrollRequest {
  direction?: "up" | "down";
  amount?: number;
}

/** Mouse drag request. */
export interface ComputerDragRequest {
  from: ComputerPoint;
  to: ComputerPoint;
}

/** Mouse button request. */
export interface ComputerButtonRequest {
  button?: ComputerMouseButton;
}

/** Keyboard text request. */
export interface ComputerTypeRequest {
  text: string;
  delay_in_ms?: number;
}

/** Keyboard key or key-combination request. */
export interface ComputerPressRequest {
  keys: string[];
}

/** Desktop clipboard payload. */
export interface ComputerClipboard {
  text: string;
}

/** Open a URL or desktop target. */
export interface ComputerOpenRequest {
  target: string;
}

/** Launch an installed desktop application. */
export interface ComputerLaunchRequest {
  application: string;
  uri?: string;
}

/** Visible desktop window. */
export interface ComputerWindow {
  id: string;
  title?: string;
}

/** Desktop window geometry. */
export interface ComputerWindowGeometry {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  screen: number;
}

/** Window move request. */
export interface ComputerWindowMoveRequest {
  x: number;
  y: number;
}

/** Window resize request. */
export interface ComputerWindowResizeRequest {
  width: number;
  height: number;
}

/** Configured desktop screen. VNC tokens are not returned here. */
export interface ComputerScreen {
  screen_id: ComputerScreenId | string;
  display: string;
  width: number;
  height: number;
  vnc_port: number;
  novnc_port: number;
}

/** Create or resize a desktop screen. */
export interface ComputerCreateScreenRequest {
  width?: number;
  height?: number;
}

/** Live noVNC connection details for one screen. */
export interface ComputerScreenConnection {
  screen_id: ComputerScreenId | string;
  port: number;
  path: string;
  token: string;
  expires_at: string;
  url?: string;
}

/** Options for listing windows. */
export interface ComputerListWindowsOptions extends ComputerScreenOptions {
  application?: string;
}

// ── Egress / bandwidth / resize ─────────────────────────────────────────

/** Body of `Sandbox.setEgress` — replaces the egress allowlist. */
export interface SetEgressRequest {
  /** `host:port` allow rules. `null`, omitted, or `[]` means allow all. */
  egress?: string[] | null;
}

/** The sandbox's current egress allowlist. Returned by `getEgress` / `setEgress`. */
export interface EgressView {
  id: string;
  /** Active `host:port` allow rules. Empty = allow all. */
  egress: string[];
}

/** Bandwidth quota and usage counters. Returned by `getBandwidth` / `rechargeBandwidth`. */
export interface BandwidthView {
  id: string;
  /** Total transferable byte quota. -1 = unmetered. */
  quota_bytes: number;
  /** Egress bytes — billed against the quota. */
  used_bytes: number;
  /** Inbound bytes — observed, never enforced. */
  ingress_bytes: number;
  /** Bytes left before the VM is network-capped. */
  remaining_bytes: number;
  /** True once the quota is exhausted and egress is blocked. */
  capped: boolean;
}

/** Body of `Sandbox.rechargeBandwidth`. */
export interface RechargeBandwidthRequest {
  /** Bytes to add to the quota. */
  add_bytes: number;
}

/** Body of `Sandbox.resize`. */
export interface ResizeSandboxRequest {
  /** New overlay disk size in MiB. Must be larger than the current size. */
  disk_mib: number;
}

/** Result of `Sandbox.resize` — the disk size after the grow. */
export interface ResizeSandboxResponse {
  id: string;
  /** New overlay disk size in MiB. */
  disk_mib: number;
}

// ── Identity ────────────────────────────────────────────────────────────

/** Per-state sandbox counts for the calling identity. */
export interface WhoAmIStatsView {
  /** Sandboxes currently `running`. */
  running: number;
  /** Sandboxes currently `paused`. */
  paused: number;
  /** Sandboxes in any other state. */
  other: number;
  /** Total non-destroyed sandboxes. */
  total: number;
}

/** Identity behind the configured API key. Returned by `whoami()`. */
export interface WhoAmIView {
  /** Stable id of the authenticated user. */
  user_id: string;
  /** Sandbox counts grouped by lifecycle state. */
  stats: WhoAmIStatsView;
}

// ── Templates ───────────────────────────────────────────────────────────

/** Body of `templates.create` — a Dockerfile to build into a sandbox rootfs. */
export interface TemplateCreateRequest {
  name: string;
  /** Dockerfile source built into the rootfs image. */
  dockerfile: string;
  /** Base rootfs catalog name to build on top of. Empty = host default. */
  base?: string;
}

/** Build state of a template. `ready` once the rootfs image is usable. */
export type TemplateStatus = "pending" | "building" | "ready" | "failed";

/** A custom rootfs template. Returned by the templates endpoints. */
export interface TemplateView {
  id: string;
  name: string;
  /** Base rootfs the template was built on. */
  base: string;
  status: TemplateStatus;
  /** Size of the built ext4 rootfs image, in bytes. */
  ext4_size_bytes: number;
  /** RFC 3339 timestamp of when the template row was created. */
  created_at: string;
  /** RFC 3339 timestamp of when the build finished. Absent until `ready`. */
  built_at?: string;
  /** Present only on detail GET with `include: "dockerfile"`. */
  dockerfile?: string;
}

/** Options for `templates.get`. */
export interface GetTemplateOptions extends RequestOptions {
  /** Set to `"dockerfile"` to include the original build source in the response. */
  include?: "dockerfile";
}

/** One line of a `?follow=true` template log stream. */
export interface TemplateLogEvent {
  ts?: string;
  level?: string;
  line?: string;
  attempt?: number;
  /** Terminal frame: `{ final: true, status: "ready" | "failed" }`. */
  final?: boolean;
  status?: string;
  [key: string]: unknown;
}

/** Options for `templates.logs` / `templates.followLogs`. */
export interface TemplateLogsOptions extends RequestOptions {
  /** Filter to one build attempt. Default = all attempts. */
  attempt?: number;
}

// ── Disks ───────────────────────────────────────────────────────────────

/** Storage backend for a registered disk. Only `s3` today. */
export type DiskKind = "s3";

/** Non-secret S3 disk configuration. Persisted server-side as JSON. */
export interface DiskConfig {
  bucket: string;
  endpoint: string;
  region?: string;
  /** Force path-style addressing (`endpoint/bucket/key`) instead of
   *  virtual-hosted (`bucket.endpoint/key`). Needed for MinIO / R2 with
   *  custom domains. */
  use_path_style?: boolean;
}

/** Bucket credentials. Sent only on create; AES-GCM-encrypted at rest and
 *  never returned by any read endpoint. */
export interface DiskCredentials {
  access_key: string;
  secret_key: string;
}

/** Body of `POST /v1/disks`. */
export interface DiskCreateRequest {
  /** User-scoped name. Must match `^[a-z0-9][a-z0-9-]{0,62}$`. */
  name: string;
  kind: DiskKind;
  config: DiskConfig;
  credentials: DiskCredentials;
}

/** User-facing projection of a registered disk. Credentials never appear here. */
export interface DiskView {
  id: string;
  name: string;
  kind: DiskKind;
  /** Server returns this as a JSON blob; the SDK exposes it as parsed JSON. */
  config: DiskConfig;
  created_at: string;
}

/** One element of `CreateSandboxRequest.disks` or the body of
 *  `POST /v1/sandboxes/:id/disks`. */
export interface DiskAttachment {
  /** A `disk_<ulid>` id or the user-scoped disk name. */
  disk_id: string;
  /** Absolute path inside the VM, e.g. `/mnt/data`. */
  mount_path: string;
  /** Optional bucket sub-folder to expose at `mount_path`. Empty = bucket
   *  root. Must not start with `/` and must not contain `..`. */
  sub_path?: string;
}

/** Mount status reported by the in-VM agent. */
export type DiskMountStatus = "pending" | "mounted" | "error" | "unmounting";

/** Per-attachment projection returned from
 *  `GET /v1/sandboxes/:id/disks`. */
export interface SandboxDiskView {
  /** The `disk_<ulid>` id of the registered disk. */
  disk_id: string;
  name: string;
  kind: DiskKind;
  config: DiskConfig;
  /** Absolute path inside the guest where the disk is mounted. */
  mount_path: string;
  /** Bucket sub-folder exposed at `mount_path`, when set. */
  sub_path?: string;
  mount_status: DiskMountStatus;
  /** Failure detail when `mount_status` is `error`. */
  mount_error?: string;
}

/** Result of `disks.delete`. */
export interface DiskDeletedResponse {
  deleted: boolean;
}

/** Result of `Sandbox.detachDisk`. */
export interface DiskDetachedResponse {
  detached: boolean;
}

/** Options for {@link Sandbox.attachDisk}. */
export interface AttachDiskOptions {
  /** A `disk_<ulid>` id or the user-scoped disk name. */
  diskId: string;
  /** Absolute path inside the guest, e.g. `/mnt/data`. */
  mountPath: string;
  /** Optional bucket sub-folder to expose at `mountPath`. */
  subPath?: string;
}

/** Options for {@link Sandbox.detachDisk}. */
export interface DetachDiskOptions {
  /** A `disk_<ulid>` id or the user-scoped disk name. */
  diskId: string;
  /**
   * Absolute path inside the guest where the disk is currently mounted.
   * Required — the same disk may be attached at multiple paths and the
   * composite key is (sandbox, disk, mountPath).
   */
  mountPath: string;
}

// ── Networks ────────────────────────────────────────────────────────────

/** Body of `networks.create`. */
export interface NetworkCreateRequest {
  name: string;
}

/** A sandbox attached to an overlay network, with its address on that network. */
export interface NetworkMember {
  sandbox_id: string;
  status: string;
  /** The member's IP on this overlay network. Absent (`omitempty`) until
   *  the membership is programmed. */
  ip?: string;
  /** The member sandbox's user-facing name, when set (`omitempty`). */
  name?: string;
}

/** An overlay network. Returned by the networks endpoints. */
export interface Network {
  id: string;
  name: string;
  /** RFC 3339 timestamp of when the network was created. */
  created_at: string;
  /** Number of attached sandboxes. Present on list responses. */
  member_count?: number;
  /** Attached sandboxes with their per-network addresses. Present on detail GET. */
  members?: NetworkMember[];
}

// ── Misc ────────────────────────────────────────────────────────────────

/** Generic acknowledgement returned by endpoints with no richer payload. */
export interface OKResponse {
  ok: boolean;
}

/** Liveness probe result. Returned by `healthz()`. */
export interface HealthzResponse {
  /** True once the control plane process is up. */
  up: boolean;
}

/** Readiness probe result. Returned by `readyz()`. */
export interface ReadyzResponse {
  ready: boolean;
  /** Why the control plane is not ready, when `ready` is false. */
  reason?: string;
  /** Milliseconds since the scheduler last completed a healthy pass. */
  scheduler_last_ok_ms_ago?: number;
}

// ── Handle option types ─────────────────────────────────────────────────

/**
 * Options for `createSandbox` / `Sandbox.create`: per-request overrides
 * (headers, `timeoutMs`, `signal`, retry) from {@link RequestOptions}.
 *
 * `createSandbox` is synchronous — the control plane holds the create request
 * open until the sandbox is `running` — so there is no client-side wait to
 * configure. Bound or cancel the call with `timeoutMs` / `signal`.
 */
export interface CreateSandboxOptions extends RequestOptions {
  /**
   * @deprecated Has no effect. `createSandbox` resolves only once the sandbox
   * is `running` (the POST does not return earlier), so there is nothing to
   * wait for. Use `timeoutMs` / `signal` to bound or cancel the call instead.
   * Scheduled for removal in a future minor.
   */
  wait?: boolean;
  /**
   * @deprecated Has no effect. See {@link CreateSandboxOptions.wait}; use
   * `timeoutMs` to bound the create call.
   */
  waitTimeoutMs?: number;
}

/** Options for the `Sandbox.waitUntil*` pollers. */
export interface WaitOptions {
  /** Wait budget in ms. Default 120000. */
  timeoutMs?: number;
  /** Abort signal to cancel the wait. */
  signal?: AbortSignal;
  /** Per-request options (headers, retry, per-request timeout) applied to
   *  each poll refresh. `timeoutMs` above is the wait budget, not the
   *  per-request timeout, so per-request options are carried separately. */
  request?: RequestOptions;
}
