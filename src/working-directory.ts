/** Apply a working directory without interpolating paths or command arguments. */
export function commandInDirectory(
  cmd: string,
  args: string[],
  cwd?: string,
): { cmd: string; args: string[] } {
  if (cwd === undefined) return { cmd, args };
  if (typeof cwd !== "string" || !cwd.startsWith("/") || cwd.includes("\0"))
    throw new TypeError("cwd must be an absolute path without NUL characters");
  if (!cmd || cmd.startsWith("-")) throw new TypeError("Invalid command executable");
  return {
    cmd: "sh",
    args: ["-c", 'cd -P -- "$1" && shift && exec "$@"', "createos-cwd", cwd, cmd, ...args],
  };
}
