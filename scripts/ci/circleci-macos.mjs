import { createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { setTimeout as delay } from "node:timers/promises";

const {
  CIRCLECI_TOKEN,
  CIRCLECI_PROJECT_SLUG,
  CIRCLECI_PIPELINE_DEFINITION_ID,
  RELEASE_SHA,
  FLUX_RELEASE_VERSION = "",
  FLUX_BUILD_NUMBER = "",
  FLUX_ITCH_DOWNLOAD_ORIGIN = "",
} = process.env;
const task = process.argv[2];
const branch = process.env.GITHUB_HEAD_REF || "main";
// What each task leaves behind.
const files = {
  test: [],
  package: [`Flux-Server-${FLUX_RELEASE_VERSION}-mac-arm64.dmg`, "flux-server-macos-arm64.tar.gz"],
  app: ["mac-message", `Flux-${FLUX_RELEASE_VERSION}-mac-arm64.dmg`],
};

if (!CIRCLECI_TOKEN || !CIRCLECI_PROJECT_SLUG || !CIRCLECI_PIPELINE_DEFINITION_ID) {
  throw new Error(
    "Set the CIRCLECI_TOKEN secret and the CIRCLECI_PROJECT_SLUG and CIRCLECI_PIPELINE_DEFINITION_ID variables.",
  );
}
if (!/^[a-f0-9]{40}$/.test(RELEASE_SHA ?? "") || !(task in files)) {
  throw new Error(`Expected a release commit SHA and one of ${Object.keys(files).join(", ")}.`);
}
if (
  files[task].length &&
  FLUX_BUILD_NUMBER &&
  (!/^\d+\.\d+\.\d+$/.test(FLUX_RELEASE_VERSION) || !/^\d+$/.test(FLUX_BUILD_NUMBER))
) {
  throw new Error("Packaging needs a reserved version and build number.");
}

const project = "/project/" + CIRCLECI_PROJECT_SLUG.split("/").map(encodeURIComponent).join("/");
const headers = { "Circle-Token": CIRCLECI_TOKEN };

async function circle(path, body, allowNotFound = false) {
  const response = await fetch("https://circleci.com/api/v2" + path, {
    method: body ? "POST" : "GET",
    headers: body ? { ...headers, "Content-Type": "application/json" } : headers,
    body: body && JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (allowNotFound && response.status === 404) return null;
  if (!response.ok) throw new Error(`CircleCI returned HTTP ${response.status} for ${path}`);
  return response.json();
}

const { id } = await circle(project + "/pipeline/run", {
  definition_id: CIRCLECI_PIPELINE_DEFINITION_ID,
  config: { branch },
  checkout: { branch },
  parameters: {
    "macos-task": task,
    // The Rust player and server stay on the Xcode they were tested with.
    xcode: ["test", "package"].includes(task) ? "26.6" : "27.3",
    "release-sha": RELEASE_SHA,
    "release-version": FLUX_RELEASE_VERSION,
    "build-number": FLUX_BUILD_NUMBER,
    "itch-download-origin": FLUX_ITCH_DOWNLOAD_ORIGIN,
  },
});
console.log(`CircleCI pipeline ${id} running macOS ${task} for ${RELEASE_SHA}`);

async function waitForWorkflow() {
  const start = Date.now();
  const deadline = start + 80 * 60_000;
  while (Date.now() < deadline) {
    // CircleCI can take several minutes to materialize a pipeline and its
    // workflow. Only treat 404 as a hard failure after ten minutes.
    const allowNotFound = Date.now() - start < 10 * 60_000;
    const result = await circle(`/pipeline/${id}/workflow`, undefined, allowNotFound);
    const workflow = result?.items.find(({ name }) => name === "macos-fallback");
    if (workflow?.status === "success") return workflow.id;
    if (workflow && !["created", "queued", "running"].includes(workflow.status)) {
      throw new Error(
        `CircleCI macOS workflow ${workflow.id} ended with status ${workflow.status}`,
      );
    }
    if (!workflow) {
      const state = await circle(`/pipeline/${id}`, undefined, allowNotFound);
      if (state?.state === "errored" || state?.errors?.length) {
        throw new Error(`CircleCI rejected pipeline ${id}`);
      }
    }
    await delay(15_000);
  }
  throw new Error(`Timed out waiting for CircleCI pipeline ${id}`);
}

async function downloadArtifact(url, destination) {
  const artifact = new URL(url);
  if (
    artifact.protocol !== "https:" ||
    !/^(?:[a-z0-9-]+\.)*(?:circleci\.com|circle-artifacts\.com)$/.test(artifact.hostname)
  ) {
    throw new Error("Unexpected CircleCI artifact URL");
  }
  const signal = AbortSignal.timeout(10 * 60_000);
  let response = await fetch(artifact, { headers, redirect: "manual", signal });
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const location = response.headers.get("location");
    await response.body?.cancel();
    if (!location) throw new Error("CircleCI artifact redirect has no location");
    const signedUrl = new URL(location, artifact);
    if (signedUrl.protocol !== "https:") throw new Error("Expected an HTTPS artifact redirect");
    response = await fetch(signedUrl, { signal });
  }
  if (!response.ok) throw new Error(`CircleCI artifact download returned HTTP ${response.status}`);
  const partial = destination + ".part";
  try {
    await pipeline(response.body, createWriteStream(partial), { signal });
    await rename(partial, destination);
  } finally {
    await rm(partial, { force: true });
  }
}

const workflow = await waitForWorkflow();
const { items: jobs } = await circle(`/workflow/${workflow}/job`);
const job = jobs.find(({ name, status }) => name === "macos" && status === "success");
if (!job) throw new Error("CircleCI did not report a successful macOS job.");
console.log(`CircleCI macOS job passed: ${job.job_number}`);

// PR checks have no build number and only need the result.
if (files[task].length && FLUX_BUILD_NUMBER) {
  const { items } = await circle(`${project}/${job.job_number}/artifacts`);
  const output = "dist/release-mac";
  await mkdir(output, { recursive: true });
  if (task === "app" && items.some(({ path }) => path === "macos/Flux-Mac.hbc"))
    files.app = ["mac-message", "Flux-Mac.hbc"];
  for (const name of files[task]) {
    const artifact = items.find(({ path }) => path === `macos/${name}`);
    if (!artifact) throw new Error(`CircleCI did not produce ${name}`);
    await downloadArtifact(artifact.url, join(output, name));
  }
}
