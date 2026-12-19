/** Create a sandbox from a private GitHub source, inspect it, and clean up. */
import { Sandbox } from "createos-sandbox-sdk";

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
  },
});
console.log(`created: ${sandbox.id}`);

try {
  const result = await sandbox.runCommand("git", ["-C", "/workspace/repo", "status", "--short"]);
  if (result.result.exit_code !== 0 || result.result.error)
    throw new Error("Repository inspection failed");
  console.log("Private repository cloned into /workspace/repo");
  // Run your build or analysis commands here. They do not receive the Git token.
} finally {
  await sandbox.destroy();
  console.log(`destroyed: ${sandbox.id}`);
}
