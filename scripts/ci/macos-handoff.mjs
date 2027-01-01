// Runs the release's macOS task on a GitHub-hosted runner when one picks it up
// within thirty minutes; otherwise cancels that run so the caller can hand the
// task to CircleCI. Writes `runner=github` or `runner=circleci` to
// $GITHUB_OUTPUT and fails only when the GitHub runner ran the task and it
// failed.
import { execFile } from "node:child_process";
import { appendFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const run = promisify(execFile);
const {
  GITHUB_REPOSITORY,
  GITHUB_OUTPUT,
  RELEASE_SHA,
  FLUX_RELEASE_VERSION = "",
  FLUX_BUILD_NUMBER = "",
} = process.env;
const tasks = ["test", "package", "app", "ios", "ios-check"];
const task = process.argv[2];
const workflowFile = "macos-runner.yml";
// The artifact each packaging task uploads.
const artifacts = { package: "macos", app: "mac-app", ios: "ios" };
// Rust runs stay on main so every PR shares their compile cache.
const ref = ["test", "package"].includes(task) ? "main" : process.env.GITHUB_HEAD_REF || "main";
const pickupLimit = 30 * 60_000;
const requestId = randomUUID();

if (!/^[a-f0-9]{40}$/.test(RELEASE_SHA ?? "") || !tasks.includes(task)) {
  throw new Error(`Expected a release commit SHA and one of ${tasks.join(", ")}.`);
}

async function gh(...args) {
  const { stdout } = await run("gh", args, { maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}
const api = async (path) => JSON.parse(await gh("api", `repos/${GITHUB_REPOSITORY}/${path}`));

async function handOff(runner) {
  await appendFile(GITHUB_OUTPUT, `runner=${runner}\n`);
  console.log(
    runner === "github"
      ? "GitHub macOS runner finished the task."
      : "Handing the task to CircleCI.",
  );
}

let runId;
async function cancelRun() {
  if (!runId) return;
  try {
    await gh("api", "-X", "POST", `repos/${GITHUB_REPOSITORY}/actions/runs/${runId}/cancel`);
  } catch {
    // Already finished or already cancelled.
  }
}
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    await cancelRun();
    process.exit(1);
  });
}

try {
  await gh(
    "workflow",
    "run",
    workflowFile,
    "--repo",
    GITHUB_REPOSITORY,
    "--ref",
    ref,
    "-f",
    `task=${task}`,
    "-f",
    `sha=${RELEASE_SHA}`,
    "-f",
    `request_id=${requestId}`,
    "-f",
    `version=${FLUX_RELEASE_VERSION}`,
    "-f",
    `build_number=${FLUX_BUILD_NUMBER}`,
  );
} catch (error) {
  console.log(`Could not dispatch ${workflowFile} on ${ref}: ${error.stderr || error.message}`);
  await handOff("circleci");
  process.exit(0);
}

const dispatchedAt = Date.now();
const waiting = ({ status }) => ["queued", "waiting", "pending", "requested"].includes(status);
async function findRun() {
  if (runId) return api(`actions/runs/${runId}`);
  const { workflow_runs: runs } = await api(
    `actions/workflows/${workflowFile}/runs?event=workflow_dispatch&branch=${encodeURIComponent(ref)}&per_page=30`,
  );
  const found = runs.find(({ display_title }) => display_title.endsWith(requestId));
  if (found) {
    runId = found.id;
    console.log(`Dispatched GitHub run ${found.html_url}`);
  }
  return found;
}

// The Mac app uses two jobs in a row, and either one can wait for a runner.
let result;
let jobs = [];
while (result?.status !== "completed") {
  await delay(15_000);
  result = await findRun();
  if (result) ({ jobs } = await api(`actions/runs/${runId}/jobs`));
  const queuedSince = result
    ? jobs.filter(waiting).map(({ created_at }) => Date.parse(created_at))
    : [dispatchedAt];
  if (queuedSince.some((since) => Date.now() - since > pickupLimit)) {
    console.log("No GitHub-hosted macOS runner picked up the job within thirty minutes.");
    await cancelRun();
    await handOff("circleci");
    process.exit(0);
  }
}

const failed = jobs.find(
  ({ conclusion }) => !["success", "skipped", "cancelled"].includes(conclusion),
);
if (failed)
  throw new Error(`GitHub macOS ${task} ended with ${failed.conclusion}: ${failed.html_url}`);
if (jobs.some(({ conclusion }) => conclusion === "cancelled") || result.conclusion !== "success") {
  // GitHub drops a job it can't find a runner for, or loses the runner midway.
  console.log("GitHub cancelled the macOS job.");
  await handOff("circleci");
} else {
  if (artifacts[task] && FLUX_BUILD_NUMBER) {
    await gh(
      "run",
      "download",
      String(runId),
      "--repo",
      GITHUB_REPOSITORY,
      "-n",
      artifacts[task],
      "-D",
      "dist/release-mac",
    );
  }
  await handOff("github");
}
