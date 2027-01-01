import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { buildTargets, testsRustMac } from "@scripts/build-targets";
import { github, releaseRepository, releaseVersion } from "@scripts/release-refs";

type Targets = ReturnType<typeof buildTargets>;
const packages = {
  android: { name: "Android APK", artifact: "android" },
  tv: { name: "TV APK", artifact: "tv" },
  linux: { name: "Backend (linux-x64)", artifact: "flux-server-linux-x64" },
  mac: { name: "Mac (backend, server app)", artifact: "macos" },
  mac_app: { name: "Mac app / Package", artifact: "mac-app" },
};
type Package = keyof typeof packages;
type Artifact = { name: string; expired: boolean };
type Job = { name: string; conclusion: string };
type Run = {
  id: number;
  head_repository: { full_name: string } | null;
  display_title: string;
  conclusion: string;
};

// Unknown paths and shared inputs must still run Worker validation.
export function needsWorker(files: string[]) {
  return files.some((file) => !/^apps\/(mobile|tv|macos|server|server-macos|web)\//.test(file));
}

// Only ignore known independent app directories. Shared files, tooling and
// workflow changes invalidate every result, even when they don't select an app.
export function reusableJobs(files: string[], targets: Targets) {
  const only = (...apps: string[]) =>
    files.every((file) => apps.some((app) => file.startsWith(`apps/${app}/`)));
  return {
    checks: only("tv"),
    worker: only("tv"),
    mac_tests: only("tv", "mobile"),
    android: targets.mobile && only("tv", "macos"),
    ios: targets.mobile && only("tv", "macos"),
    windows: targets.server && only("tv", "mobile", "macos"),
    tv: targets.tv && only("mobile", "macos"),
    linux: targets.server && only("tv", "mobile", "macos"),
    mac: targets.server && only("tv", "mobile", "macos"),
    mac_app: targets.macos && only("tv", "macos"),
  };
}

export function reusablePackages(
  allowed: ReturnType<typeof reusableJobs>,
  jobs: Job[],
  artifacts: Artifact[],
  version: string,
  number: string,
) {
  const reusable: Partial<Record<Package, string>> = {};
  for (const key of Object.keys(packages) as Package[]) {
    const pkg = packages[key];
    const name = `${pkg.name} ${version}-build.${number}`;
    if (
      allowed[key] &&
      jobs.some((j) => j.name === name && j.conclusion === "success") &&
      artifacts.some((a) => !a.expired && a.name === pkg.artifact)
    ) {
      reusable[key] = pkg.artifact;
    }
  }
  return reusable;
}

const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).trimEnd();
const diff = (base: string, head: string) =>
  git("diff", "--no-renames", "--name-only", "-z", base, head).split("\0").filter(Boolean);
const api = async (path: string) =>
  JSON.parse(await github(["api", `repos/${releaseRepository()}/actions/${path}`]));

async function reuse(base: string, head: string, targets: Targets, publish: boolean) {
  const outputs: Record<string, string | number> = {};
  const attempted = new Set<string>();
  const { workflow_runs }: { workflow_runs: Run[] } = await api(
    publish
      ? "workflows/release.yml/runs?event=push&branch=main&per_page=30"
      : "workflows/validation.yml/runs?event=pull_request&per_page=30",
  );
  const prefix = publish ? "Publish " : `Verify #${process.env.PR} ${process.env.BASE_SHA} `;
  const candidates = workflow_runs.filter(
    (run) =>
      run.id !== Number(process.env.GITHUB_RUN_ID) &&
      run.head_repository?.full_name === releaseRepository() &&
      run.display_title.startsWith(prefix) &&
      ["failure", "success", "cancelled"].includes(run.conclusion),
  );
  // A second TV fix may still use packages from the original reservation.
  // Walk back only through consecutive failed merges that never published.
  let expected = process.env.BASE_SHA;
  for (const run of candidates.slice(0, 5)) {
    const sha = run.display_title.slice(prefix.length);
    if (!/^[a-f0-9]{40}$/.test(sha)) continue;
    if (publish && (run.conclusion !== "failure" || sha !== expected || sha === base)) break;
    const files = diff(sha, head);
    const allowed = reusableJobs(files, targets);
    if (!publish && !Object.values(allowed).some(Boolean)) continue;
    const { jobs }: { jobs: Job[] } = await api(`runs/${run.id}/jobs?per_page=100`);
    const passed = (name: string) =>
      jobs.some((j) => j.name === name && j.conclusion === "success");
    if (!passed("Plan release")) break;
    if (!publish) {
      const checks = {
        checks: "Tests and type checks",
        worker: "Worker checks",
        mac_tests: "macOS tests",
        mac_app: "Mac app / Package",
        android: "Android checks",
        ios: "iOS simulator",
        windows: "Windows check",
      };
      for (const key of Object.keys(checks) as (keyof typeof checks)[]) {
        if (!allowed[key] || attempted.has(key)) continue;
        const job = jobs.find((j) => j.name === checks[key]);
        if (!job || job.conclusion === "skipped") continue;
        attempted.add(key);
        if (job.conclusion === "success") outputs[key] = run.id;
      }
      continue;
    }
    if (!jobs.some((j) => j.name === "Publish GitHub release" && j.conclusion === "skipped")) break;
    expected = git("rev-parse", `${sha}^1`);
    const tag = git("tag", "--list", "build-number/*", "--sort=-version:refname").split("\n")[0];
    const number = tag?.match(/^build-number\/(\d+)$/)?.[1];
    if (!number || git("rev-parse", `refs/tags/${tag}`) !== sha) continue;
    const version = releaseVersion(
      JSON.parse(git("show", `${head}:package.json`)).version,
      git("tag", "--list", "v*").split("\n"),
      "patch",
    );
    const { artifacts } = await api(`runs/${run.id}/artifacts?per_page=100`);
    const reusable = reusablePackages(allowed, jobs, artifacts, version, number);
    const names = Object.values(reusable);
    for (const key of Object.keys(reusable)) outputs[key] = run.id;
    if (names.length) {
      outputs.version = version;
      outputs.build_number = number;
      outputs.artifacts = names.join(" ");
      outputs.run = run.id;
    }
    break;
  }
  return outputs;
}

if (import.meta.main) {
  const { BASE_SHA, HEAD_SHA, GITHUB_OUTPUT, PUBLISH } = process.env;
  if (!BASE_SHA || !HEAD_SHA || !GITHUB_OUTPUT) throw new Error("Missing release inputs");
  const publish = PUBLISH === "true";
  // The last pre-migration release tag is on the old release branch.
  const last = git("tag", "--list", "v*-build.*", "--sort=-version:refname")
    .split("\n")
    .find((tag) => /^v\d+\.\d+\.\d+-build\.\d+$/.test(tag));
  const base =
    publish && last ? git("rev-list", "-1", last) : git("merge-base", BASE_SHA, HEAD_SHA);
  const files = diff(base, HEAD_SHA);
  const targets = buildTargets(
    files,
    "",
    !publish && files.includes(".github/workflows/validation.yml"),
  );
  if (!publish && files.includes(".github/workflows/tv-validation.yml")) targets.tv = true;
  const rustMac = !publish && testsRustMac(files);
  const outputs: Record<string, string | boolean | number> = {
    needs_worker: needsWorker(files),
    any_build: rustMac || Object.values(targets).some(Boolean),
    rust_mac: rustMac,
    tv_only: files.length > 0 && files.every((file) => file.startsWith("apps/tv/")),
  };
  if (!publish && last) {
    const pending = buildTargets(diff(last, BASE_SHA));
    outputs.pending = Object.entries(pending)
      .filter(([, changed]) => changed)
      .map(([app]) => app)
      .join(", ");
  }
  for (const [key, value] of Object.entries(targets)) outputs[`build_${key}`] = value;
  try {
    if (outputs.any_build && (publish || !outputs.tv_only)) {
      Object.assign(outputs, await reuse(base, HEAD_SHA, targets, publish));
      if (!outputs.needs_worker) delete outputs.worker;
    }
  } catch (error) {
    console.warn("Could not confirm prior results. Running fresh jobs.", error);
  }
  const lines = Object.entries(outputs)
    .map(([key, value]) => `${key}=${value}\n`)
    .join("");
  console.log(lines);
  appendFileSync(GITHUB_OUTPUT, lines);
}
