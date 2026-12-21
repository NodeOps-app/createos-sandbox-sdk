/** Initialize a project from a tar.gz archive or ZIP, then clean up. */
import { Sandbox } from "createos-sandbox-sdk";

const sandbox = await Sandbox.create({
  shape: "s-1vcpu-1gb",
  rootfs: "devbox:1",
  timeout_minutes: 10,
  source: {
    type: "archive",
    url:
      process.env.ARCHIVE_URL ??
      "https://registry.npmjs.org/@nodeops-createos/sandbox/-/sandbox-0.8.5.tgz",
    stripComponents: Number(process.env.ARCHIVE_STRIP_COMPONENTS ?? "1"),
  },
});
console.log(`created: ${sandbox.id}`);
try {
  const inspected = await sandbox.runCommand("pwd");
  const overridden = await sandbox.runCommand("pwd", [], { cwd: "/tmp" });
  if (
    inspected.result.exit_code !== 0 ||
    inspected.result.error ||
    inspected.result.stdout.trim() !== "/workspace/repo" ||
    overridden.result.exit_code !== 0 ||
    overridden.result.error ||
    overridden.result.stdout.trim() !== "/tmp"
  )
    throw new Error("Archive working directory verification failed");
  console.log("Archive source initialized into /workspace/repo");
  // Run project commands here. Signed archive URLs are not passed to them.
} finally {
  await sandbox.destroy();
  console.log(`destroyed: ${sandbox.id}`);
}
