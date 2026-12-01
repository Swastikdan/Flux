#!/usr/bin/env bun
/**
 * One-command Cloudflare deploy for Flux Sync.
 *
 *   cd services/sync && bun run setup:cloudflare
 *
 * Logs in to Cloudflare if needed, creates (or reuses) the D1 database, writes
 * its id into wrangler.toml, sets the sign-in options you choose, applies the
 * migrations and deploys. Safe to run again: every step is idempotent.
 *
 * Non-interactive: pass answers as env vars, e.g.
 *   CLERK_PUBLISHABLE_KEY=pk_live_… SYNC_USERS=alice,bob bun run setup:cloudflare --yes
 */
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";

const root = join(import.meta.dir, "..");
const tomlPath = join(root, "wrangler.toml");
const assumeYes = process.argv.includes("--yes") || process.argv.includes("-y");
const rl = createInterface({ input: process.stdin, output: process.stdout });

async function ask(question: string, fallback = "") {
  if (assumeYes) return fallback;
  const answer = (await rl.question(`${question}${fallback ? ` [${fallback}]` : ""}: `)).trim();
  return answer || fallback;
}

function wrangler(args: string[], options: { input?: string; quiet?: boolean } = {}) {
  const result = Bun.spawnSync(["bunx", "wrangler", ...args], {
    cwd: root,
    stdin: options.input === undefined ? "inherit" : new TextEncoder().encode(options.input),
    stdout: options.quiet ? "pipe" : "inherit",
    stderr: options.quiet ? "pipe" : "inherit",
  });
  return { ok: result.exitCode === 0, out: result.stdout?.toString() ?? "", err: result.stderr?.toString() ?? "" };
}

function step(text: string) {
  console.log(`\n\x1b[1m→ ${text}\x1b[0m`);
}

function setToml(toml: string, key: string, value: string) {
  const line = new RegExp(`^${key}\\s*=.*$`, "m");
  const quoted = `${key} = ${JSON.stringify(value)}`;
  if (line.test(toml)) return toml.replace(line, quoted);
  return toml.replace(/^\[vars\]\s*$/m, `[vars]\n${quoted}`);
}

async function main() {
  console.log("Flux Sync · Cloudflare setup\n");

  step("Checking Cloudflare login");
  if (!wrangler(["whoami"], { quiet: true }).out.includes("associated with the email")) {
    if (!wrangler(["login"]).ok) throw new Error("Cloudflare login failed.");
  }

  step("Creating the D1 database (or reusing it)");
  let toml = readFileSync(tomlPath, "utf8");
  const name = /database_name\s*=\s*"([^"]+)"/.exec(toml)?.[1] ?? "flux-sync";
  const list = wrangler(["d1", "list", "--json"], { quiet: true });
  let id: string | undefined;
  try {
    id = (JSON.parse(list.out) as { name: string; uuid: string }[]).find((db) => db.name === name)?.uuid;
  } catch { /* older wrangler: fall through to create */ }
  if (!id) {
    const created = wrangler(["d1", "create", name], { quiet: true });
    id = /database_id\s*=\s*"([0-9a-f-]{36})"/.exec(created.out)?.[1] ?? /"uuid":\s*"([0-9a-f-]{36})"/.exec(created.out)?.[1];
    if (!id) throw new Error(`Could not create the D1 database:\n${created.out}${created.err}`);
  }
  toml = toml.replace(/database_id\s*=\s*"[^"]*"/, `database_id = "${id}"`);
  console.log(`  database ${name} → ${id}`);

  step("Sign-in");
  const current = /CLERK_PUBLISHABLE_KEY\s*=\s*"([^"]*)"/.exec(toml)?.[1] ?? "";
  const clerkKey = process.env.CLERK_PUBLISHABLE_KEY ?? await ask("Clerk publishable key for accounts (blank to skip)", current);
  if (clerkKey && !/^pk_(test|live)_/.test(clerkKey)) throw new Error("That is not a Clerk publishable key (pk_test_… / pk_live_…).");
  toml = setToml(toml, "CLERK_PUBLISHABLE_KEY", clerkKey);
  const serviceName = process.env.SERVICE_NAME ?? await ask("Service name shown on the sign-in page", "Flux Sync");
  toml = setToml(toml, "SERVICE_NAME", serviceName);
  writeFileSync(tomlPath, toml);

  const users = (process.env.SYNC_USERS ?? await ask("Access-token users without accounts, comma-separated (blank to skip)"))
    .split(",").map((u) => u.trim()).filter(Boolean);
  let tokens: string | null = null;
  if (users.length) {
    if (users.some((u) => !/^[a-z0-9_.-]{1,64}$/i.test(u))) throw new Error("User names may use letters, digits, . _ and - only.");
    tokens = users.map((user) => `${user}:${randomBytes(32).toString("hex")}`).join(",");
    if (!wrangler(["secret", "put", "SYNC_TOKENS"], { input: tokens, quiet: true }).ok) {
      // The secret needs the worker to exist: deploy first, then retry below.
      tokens = `retry:${tokens}`;
    }
  }
  if (!clerkKey && !users.length) console.log("  ! No sign-in method chosen: nobody will be able to sign in until you add one.");

  step("Applying migrations");
  if (!wrangler(["d1", "migrations", "apply", name, "--remote"], { input: "y\n" }).ok) throw new Error("Migrations failed.");

  step("Deploying");
  const deploy = wrangler(["deploy"], { quiet: true });
  process.stdout.write(deploy.out);
  if (!deploy.ok) throw new Error(`Deploy failed:\n${deploy.err}`);
  if (tokens?.startsWith("retry:")) {
    tokens = tokens.slice("retry:".length);
    if (!wrangler(["secret", "put", "SYNC_TOKENS"], { input: tokens, quiet: true }).ok) throw new Error("Could not save SYNC_TOKENS.");
  }
  const url = /https:\/\/[^\s]+\.workers\.dev/.exec(deploy.out)?.[0];

  console.log("\n\x1b[32m✓ Flux Sync is live\x1b[0m");
  if (url) {
    console.log(`  Server:   ${url}`);
    if (clerkKey) console.log(`  Sign-in:  ${url}/link   (add this origin to your Clerk app's allowed origins)`);
  }
  if (tokens) {
    console.log("\n  Access tokens — give each person theirs; they are not shown again:");
    for (const pair of tokens.split(",")) console.log(`    ${pair.replace(":", "  →  ")}`);
  }
  console.log("\n  In Flux: Settings → Sync → Use a custom server, and enter the server address.");
}

main().then(() => rl.close(), (error) => {
  rl.close();
  console.error(`\n\x1b[31m✗ ${error instanceof Error ? error.message : error}\x1b[0m`);
  process.exit(1);
});
