/** Create a sandbox from a private GitHub source, inspect it, and clean up. */
import { Sandbox } from "createos-sandbox-sdk";

const revision = process.env.GIT_REVISION;

const sandbox = await Sandbox.create({
  shape: "s-1vcpu-1gb",
  rootfs: "devbox:1",
  timeout_minutes: 10,
  source: {
    type: "git",
    url: process.env.GIT_REPO_URL ?? "",
    username: "x-access-token",
    password: process.env.GIT_ACCESS_TOKEN ?? "",
    depth: 1,
    ...(revision === undefined ? {} : { revision }),
  },
});
console.log(`created: ${sandbox.id}`);

try {
  // Commands default to /workspace/repo; an override applies only to this call.
  const location = await sandbox.runCommand("pwd", [], { cwd: "/tmp" });
  if (
    location.result.exit_code !== 0 ||
    location.result.error ||
    location.result.stdout.trim() !== "/tmp"
  )
    throw new Error("Working directory override failed");
  const result = await sandbox.runCommand("git", ["status", "--short"]);
  if (result.result.exit_code !== 0 || result.result.error)
    throw new Error("Repository inspection failed");
  console.log("Private repository cloned into /workspace/repo");
  // Run your build or analysis commands here. They do not receive the Git token.
} finally {
  await sandbox.destroy();
  console.log(`destroyed: ${sandbox.id}`);
}
