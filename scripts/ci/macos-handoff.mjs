// Runs the release's macOS task on a GitHub-hosted runner when one picks it up
// within five minutes; otherwise cancels that run so the caller can hand the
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
  BUILD_MACOS = "false",
  BUILD_SERVER = "false",
} = process.env;
const task = process.argv[2];
const workflowFile = "macos-runner.yml";
// The dispatched workflow is read from `release`, so its check never lands on
// the pull request's head commit.
const ref = "release";
const pickupLimit = 30 * 60_000;
const requestId = randomUUID();

if (!/^[a-f0-9]{40}$/.test(RELEASE_SHA ?? "") || !["test", "package"].includes(task)) {
  throw new Error("Expected a release commit SHA and a test or package task.");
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
    "-f",
    `build_macos=${BUILD_MACOS}`,
    "-f",
    `build_server=${BUILD_SERVER}`,
  );
} catch (error) {
  console.log(`Could not dispatch ${workflowFile} on ${ref}: ${error.stderr || error.message}`);
  await handOff("circleci");
  process.exit(0);
}

const dispatchedAt = Date.now();
async function findJob() {
  if (!runId) {
    const { workflow_runs: runs } = await api(
      `actions/workflows/${workflowFile}/runs?event=workflow_dispatch&branch=${ref}&per_page=30`,
    );
    runId = runs.find(({ display_title }) => display_title.endsWith(requestId))?.id;
    if (!runId) return null;
    console.log(`Dispatched GitHub run ${runId}`);
  }
  const { jobs } = await api(`actions/runs/${runId}/jobs`);
  return jobs[0] ?? null;
}

// Wait for a runner to pick the job up.
let job = null;
while (Date.now() - dispatchedAt < pickupLimit) {
  job = await findJob();
  if (job && job.status !== "queued" && job.status !== "waiting" && job.status !== "pending") break;
  job = null;
  await delay(15_000);
}
if (!job) {
  console.log("No GitHub-hosted macOS runner picked up the job within thirty minutes.");
  await cancelRun();
  await handOff("circleci");
  process.exit(0);
}

console.log(`GitHub runner ${job.runner_name ?? ""} started the macOS ${task}.`);
while (job.status !== "completed") {
  await delay(30_000);
  job = await findJob();
}

if (job.conclusion === "success") {
  if (task === "package" && FLUX_BUILD_NUMBER !== "1") {
    await gh(
      "run",
      "download",
      String(runId),
      "--repo",
      GITHUB_REPOSITORY,
      "-n",
      "macos",
      "-D",
      "dist/release-mac",
    );
  }
  await handOff("github");
} else if (job.conclusion === "cancelled") {
  // The runner was lost mid-task; CircleCI can still finish it.
  console.log("The GitHub macOS job was cancelled after it started.");
  await handOff("circleci");
} else {
  throw new Error(`GitHub macOS ${task} ended with ${job.conclusion}: ${job.html_url}`);
}
