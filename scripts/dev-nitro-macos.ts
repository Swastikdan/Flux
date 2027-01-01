/** `bun run dev macos`: starts the NitroUI dev server, then builds and opens Flux Dev. */
import { join } from "node:path";

const cwd = join(import.meta.dir, "../apps/mobile");
const server = Bun.spawn(["bun", "run", "macos:start"], {
  cwd,
  stdio: ["inherit", "inherit", "inherit"],
});
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => server.kill(signal));

const ready = async () => {
  while (server.exitCode === null) {
    const response = await fetch("http://localhost:8081/client.js", { method: "HEAD" }).catch(
      () => null,
    );
    if (response) return true;
    await Bun.sleep(300);
  }
  return false;
};
if (await ready()) {
  const app = Bun.spawn(["bun", "run", "macos", ...process.argv.slice(2)], {
    cwd,
    stdio: ["ignore", "inherit", "inherit"],
  });
  // The dev server stays up after a failed build, so a fix only needs the app built again.
  if (await app.exited)
    console.error("Fix the error above, then run `bun run macos` in apps/mobile.");
}
process.exit(await server.exited);
