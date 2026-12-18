/** Clone a private GitHub repository using a token passed only to one command. */
import { Sandbox } from "createos-sandbox-sdk";
import { cloneScript, repositoryUrl } from "./clone.ts";

const repo = repositoryUrl(process.env.GIT_REPO_URL ?? "");
const token = process.env.GIT_ACCESS_TOKEN;
if (!token || /[\r\n]/.test(token)) {
  throw new Error("Set GIT_ACCESS_TOKEN to a single-line GitHub token with repository read access");
}

const sandbox = await Sandbox.create({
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
  if (setup.result.exit_code !== 0) throw new Error("Could not install Git prerequisites");

  const cloned = await sandbox.runCommand(
    "sh",
    ["-c", cloneScript, "private-git-clone", repo, "/workspace/repo"],
    {
      stdin: `${token}\n`,
      timeoutMs: 180_000,
    },
  );
  // Avoid printing raw Git output or API error bodies from a credentialed command.
  if (cloned.result.exit_code !== 0) {
    throw new Error("Clone failed; check repository access, URL, and token expiry");
  }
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
