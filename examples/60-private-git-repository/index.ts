/** Clone a private GitHub repository using a token passed only to one command. */
import { CreateosSandboxClient } from "createos-sandbox-sdk";
import { cloneScript, repositoryUrl, requireHttpsApiUrl, requireCommandSuccess } from "./clone.ts";

const repo = repositoryUrl(process.env.GIT_REPO_URL ?? "");
const token = process.env.GIT_ACCESS_TOKEN;
if (!token || /[\r\n]/.test(token)) {
  throw new Error("Set GIT_ACCESS_TOKEN to a single-line GitHub token with repository read access");
}

const client = new CreateosSandboxClient();
requireHttpsApiUrl(client.baseUrl);
const sandbox = await client.createSandbox({
  shape: "s-1vcpu-1gb",
  rootfs: "devbox:1",
  labels: { example: "private-git-repository" },
  timeout_minutes: 10,
});
console.log(`created: ${sandbox.id}`);

try {
  // Install prerequisites before sending the repository token into the sandbox.
  const setup = await sandbox.runCommand(
    "sh",
    [
      "-c",
      "command -v git >/dev/null || (apt-get update -qq && apt-get install -y --no-install-recommends git ca-certificates -qq)",
    ],
    { timeoutMs: 180_000 },
  );
  requireCommandSuccess(setup.result);

  const cloned = await sandbox.runCommand(
    "sh",
    ["-c", cloneScript, "private-git-clone", repo, "/workspace/repo"],
    {
      stdin: `${token}\n`,
      timeoutMs: 180_000,
    },
  );
  // Avoid printing raw Git output or API error bodies from a credentialed command.
  requireCommandSuccess(cloned.result);
  console.log("Private repository cloned into /workspace/repo");
  // Run subsequent build or analysis commands here, without the token.
} catch {
  throw new Error(
    "Private repository example failed; check configuration and sandbox connectivity",
  );
} finally {
  await sandbox.destroy();
  console.log(`destroyed: ${sandbox.id}`);
}
