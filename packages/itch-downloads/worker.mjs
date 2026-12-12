export const platforms = new Map([
  ["mac-arm64", ["macOS", "Apple silicon", ".dmg"]],
  ["android-phone-arm64", ["Android", "ARM64", ".apk"]],
  ["server-mac-app", ["macOS", "Apple silicon", ".dmg"]],
  ["server-macos-arm64", ["macOS", "Apple silicon", ".tar.gz"]],
  ["server-linux-x64", ["Linux", "x64", ".tar.gz"]],
]);

const releaseTag = /^v\d+\.\d+\.\d+-build\.\d+$/;
const mobileAsset = /^Flux-mobile-(v\d+\.\d+\.\d+)-Android\.apk$/;
const mobileVersion = /^mobile-v(\d+)\.(\d+)\.(\d+)$/;
const headers = { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" };

function newestMobileUpload(uploads) {
  const version = (upload) =>
    mobileVersion
      .exec(upload.build.user_version ?? upload.build.userVersion)
      .slice(1)
      .map(Number);
  return Object.values(uploads ?? {})
    .filter(
      ({ channel_name, channelName, build }) =>
        (channel_name ?? channelName) === "android-policy" &&
        build?.state === "completed" &&
        mobileVersion.test(build.user_version ?? build.userVersion ?? ""),
    )
    .sort((left, right) => {
      const a = version(left);
      const b = version(right);
      return b[0] - a[0] || b[1] - a[1] || b[2] - a[2];
    })[0];
}

async function listUploads(env, signal) {
  const response = await fetch(`https://api.itch.io/games/${env.ITCH_GAME_ID}/uploads`, {
    headers: { Authorization: `Bearer ${env.ITCH_API_KEY}` },
    redirect: "manual",
    signal,
  });
  if (!response.ok) throw Error("Upload lookup failed.");
  return (await response.json()).uploads;
}

export async function latestVersions(env) {
  const versions = new Map();
  if (env.ITCH_API_KEY && /^\d+$/.test(env.ITCH_GAME_ID)) {
    try {
      const uploads = await listUploads(env, AbortSignal.timeout(2500));
      for (const { channel_name, channelName, build } of Object.values(uploads ?? {})) {
        const channel = channel_name ?? channelName;
        const tag = build?.user_version ?? build?.userVersion;
        if (
          !platforms.has(channel) ||
          build?.state !== "completed" ||
          !Number.isSafeInteger(build.id) ||
          typeof tag !== "string" ||
          !releaseTag.test(tag)
        )
          continue;
        const previous = versions.get(channel);
        if (!previous || Number(tag.split("build.")[1]) > Number(previous.split("build.")[1]))
          versions.set(channel, tag);
      }
    } catch {
      // Keep the releases fallback available when itch.io is down.
    }
  }
  return versions;
}

export async function download(request, env) {
  const [, path, value, extra] = new URL(request.url).pathname.split("/");
  const android = path === "android" ? mobileAsset.exec(value ?? "") : null;
  const policy = path === "android" && value === "mobile-update.json";
  if (
    !["GET", "HEAD"].includes(request.method) ||
    extra !== undefined ||
    !(android || policy || (platforms.has(path) && releaseTag.test(value ?? "")))
  ) {
    return new Response(null, { status: 404, headers });
  }
  if (!/^\d+$/.test(env.ITCH_GAME_ID) || !env.ITCH_API_KEY) {
    return new Response(null, { status: 503, headers });
  }

  const channel = policy ? "android-policy" : android ? "android-arm64" : path;
  const tag = android ? `mobile-${android[1]}` : value;
  try {
    const signal = AbortSignal.timeout(5000);
    const uploads = await listUploads(env, signal);
    const upload = policy
      ? newestMobileUpload(uploads)
      : Object.values(uploads ?? {}).find(
          ({ channel_name, channelName, build }) =>
            (channel_name ?? channelName) === channel &&
            build?.state === "completed" &&
            (build.user_version ?? build.userVersion) === tag,
        );
    if (!Number.isSafeInteger(upload?.build?.id))
      return new Response(null, { status: 404, headers });

    const endpoint = new URL(
      `https://api.itch.io/builds/${upload.build.id}/download/unpacked/default`,
    );
    endpoint.searchParams.set("api_key", env.ITCH_API_KEY);
    const download = await fetch(endpoint, { redirect: "manual", signal });
    const url = new URL(download.headers.get("Location") ?? "");
    if (
      download.status < 300 ||
      download.status >= 400 ||
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.origin === endpoint.origin ||
      url.searchParams.has("api_key") ||
      url.href.includes(encodeURIComponent(env.ITCH_API_KEY))
    ) {
      throw Error("Download did not return a usable redirect.");
    }
    if (request.method === "HEAD") return new Response(null, { status: 204, headers });
    return new Response(null, { status: 302, headers: { ...headers, Location: url.href } });
  } catch {
    console.error("itch.io download lookup failed");
    return new Response(null, { status: 502, headers });
  }
}
