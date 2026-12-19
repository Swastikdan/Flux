export const platforms = new Map([
  ["mac-arm64", ["macOS", "Apple silicon", ".dmg"]],
  ["android-phone-arm64", ["Android", "ARM64", ".apk"]],
  ["server-mac-app", ["macOS", "Apple silicon", ".dmg"]],
  ["server-macos-arm64", ["macOS", "Apple silicon", ".tar.gz"]],
  ["server-linux-x64", ["Linux", "x64", ".tar.gz"]],
]);

export const DEFAULT_ITCH_OWNER = "swastik-git-dev";
export const DEFAULT_ITCH_OWNER_ID = "20221480";

const ownerPattern = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i;
const slugPattern = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const channelPattern = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const releaseTag = /^v\d+\.\d+\.\d+-build\.\d+$/;
const semverTag = /^v?\d+\.\d+\.\d+$/;
const mobileAsset = /^Flux-mobile-(v\d+\.\d+\.\d+)-Android\.apk$/;
const mobileVersion = /^mobile-v(\d+)\.(\d+)\.(\d+)$/;
const validGameTag = (value) =>
  value === "latest" ||
  releaseTag.test(value) ||
  mobileVersion.test(value) ||
  semverTag.test(value);

const headers = { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" };
const jsonHeaders = { ...headers, "Content-Type": "application/json; charset=utf-8" };

const OWNER_CACHE_TTL_MS = 60_000;
const ownerCache = new Map();

class OwnerError extends Error {
  constructor(message) {
    super(message);
    this.name = "OwnerError";
  }
}

export function clearOwnerCache() {
  ownerCache.clear();
}

function configuredOwner(env) {
  const owner = String(env.ITCH_OWNER ?? DEFAULT_ITCH_OWNER)
    .trim()
    .toLowerCase();
  if (!ownerPattern.test(owner)) return null;
  const ownerIdRaw = String(env.ITCH_OWNER_ID ?? DEFAULT_ITCH_OWNER_ID).trim();
  if (!/^\d+$/.test(ownerIdRaw)) return null;
  return { owner, ownerId: ownerIdRaw };
}

function hasOwnerHostname(rawUrl, owner) {
  if (typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" && parsed.hostname.toLowerCase() === `${owner}.itch.io`;
  } catch {
    return false;
  }
}

function normalizeHandle(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replaceAll("-", "_");
}

function extractOwnedSlug(game, owner, ownerId) {
  if (!Number.isSafeInteger(game?.id) || typeof game?.url !== "string") return null;
  const gameUserId = game.user?.id ?? game.user_id ?? game.userId;
  if (gameUserId !== undefined && Number.isSafeInteger(ownerId) && gameUserId !== ownerId) {
    return null;
  }
  const gameUsername = game.user?.username;
  if (
    typeof gameUsername === "string" &&
    normalizeHandle(gameUsername) !== normalizeHandle(owner)
  ) {
    return null;
  }
  if (game.user?.url !== undefined && !hasOwnerHostname(game.user.url, owner)) {
    return null;
  }
  if (!hasOwnerHostname(game.url, owner)) {
    return null;
  }
  const parsed = new URL(game.url);
  const parts = parsed.pathname.split("/").filter(Boolean);
  if (parts.length !== 1) return null;
  const slug = parts[0].toLowerCase();
  if (!slugPattern.test(slug)) return null;
  return slug;
}

async function fetchItchJson(path, env, signal) {
  const response = await fetch(`https://api.itch.io${path}`, {
    headers: { Authorization: `Bearer ${env.ITCH_API_KEY}` },
    redirect: "manual",
    signal,
  });
  if (!response.ok) throw Error(`itch.io API lookup failed (${response.status}).`);
  return response.json();
}

async function loadOwnedGames(env, signal) {
  const ownerConfig = configuredOwner(env);
  if (!ownerConfig || !env.ITCH_API_KEY) return null;

  const cacheKey = `${ownerConfig.owner}|${ownerConfig.ownerId}|${env.ITCH_API_KEY}`;
  const cached = ownerCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const profile = await fetchItchJson("/profile", env, signal);
  const user = profile?.user;
  const userId = user?.id;
  if (
    !Number.isSafeInteger(userId) ||
    String(userId) !== ownerConfig.ownerId ||
    (user?.url !== undefined && !hasOwnerHostname(user.url, ownerConfig.owner)) ||
    (typeof user?.username === "string" &&
      normalizeHandle(user.username) !== normalizeHandle(ownerConfig.owner))
  ) {
    throw new OwnerError("API key does not belong to the configured itch.io account.");
  }

  const payload = await fetchItchJson("/profile/games", env, signal);
  const gamesBySlug = new Map();
  const gamesById = new Map();
  for (const game of Object.values(payload?.games ?? {})) {
    const slug = extractOwnedSlug(game, ownerConfig.owner, userId);
    if (!slug) continue;
    const entry = { id: game.id, slug, title: typeof game.title === "string" ? game.title : slug };
    gamesBySlug.set(slug, entry);
    gamesById.set(String(game.id), entry);
  }

  const value = { owner: ownerConfig.owner, ownerId: userId, gamesBySlug, gamesById };
  ownerCache.set(cacheKey, { value, expiresAt: Date.now() + OWNER_CACHE_TTL_MS });
  return value;
}

async function resolveOwnedGame(selector, env, signal) {
  const owned = await loadOwnedGames(env, signal);
  if (!owned) return null;
  const raw = String(selector ?? "")
    .trim()
    .toLowerCase();
  const game = /^\d+$/.test(raw) ? owned.gamesById.get(raw) : owned.gamesBySlug.get(raw);
  if (!game) return null;
  return { owner: owned.owner, game };
}

function parseVersionTuple(tag) {
  if (typeof tag !== "string") return null;
  let match = /^v(\d+)\.(\d+)\.(\d+)-build\.(\d+)$/.exec(tag);
  if (match) {
    return [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
  }
  match = mobileVersion.exec(tag);
  if (match) {
    return [Number(match[1]), Number(match[2]), Number(match[3]), 0];
  }
  match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(tag);
  if (match) {
    return [Number(match[1]), Number(match[2]), Number(match[3]), 0];
  }
  return null;
}

function compareBuilds(left, right) {
  const a = parseVersionTuple(left.user_version);
  const b = parseVersionTuple(right.user_version);
  if (a && b) {
    // Prefer build number when both carry one (keeps existing Flux ordering).
    if (a[3] !== b[3]) return b[3] - a[3];
    if (a[0] !== b[0]) return b[0] - a[0];
    if (a[1] !== b[1]) return b[1] - a[1];
    if (a[2] !== b[2]) return b[2] - a[2];
  } else if (a || b) {
    return a ? -1 : 1;
  }
  return right.build_id - left.build_id;
}

function normalizeCompletedUploads(uploads) {
  const list = [];
  for (const item of Object.values(uploads ?? {})) {
    const channel = item?.channel_name ?? item?.channelName;
    const build = item?.build;
    const userVersion = build?.user_version ?? build?.userVersion;
    if (
      typeof channel !== "string" ||
      !channelPattern.test(channel) ||
      build?.state !== "completed" ||
      !Number.isSafeInteger(build.id) ||
      typeof userVersion !== "string" ||
      !validGameTag(userVersion) ||
      userVersion === "latest"
    ) {
      continue;
    }
    list.push({
      channel,
      user_version: userVersion,
      build_id: build.id,
      updated_at: build.updated_at ?? build.updatedAt ?? item.updated_at ?? item.updatedAt ?? null,
    });
  }
  return list.sort(compareBuilds);
}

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

async function listUploads(gameId, env, signal) {
  const payload = await fetchItchJson(`/games/${gameId}/uploads`, env, signal);
  return payload?.uploads;
}

async function resolveDownloadRedirect(buildId, env, signal) {
  const endpoint = new URL(`https://api.itch.io/builds/${buildId}/download/unpacked/default`);
  endpoint.searchParams.set("api_key", env.ITCH_API_KEY);
  const response = await fetch(endpoint, { redirect: "manual", signal });
  const url = new URL(response.headers.get("Location") ?? "");
  if (
    response.status < 300 ||
    response.status >= 400 ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.origin === endpoint.origin ||
    url.searchParams.has("api_key") ||
    url.href.includes(encodeURIComponent(env.ITCH_API_KEY))
  ) {
    throw Error("Download did not return a usable redirect.");
  }
  return url.href;
}

function respondWithError(error) {
  if (error instanceof OwnerError) {
    console.error("itch.io account ownership check failed");
    return new Response(null, { status: 403, headers });
  }
  console.error("itch.io download lookup failed");
  return new Response(null, { status: 502, headers });
}

export async function latestVersions(env) {
  const versions = new Map();
  if (env.ITCH_API_KEY && /^\d+$/.test(env.ITCH_GAME_ID)) {
    try {
      const signal = AbortSignal.timeout(2500);
      const resolved = await resolveOwnedGame(env.ITCH_GAME_ID, env, signal);
      if (!resolved) return versions;
      const uploads = await listUploads(resolved.game.id, env, signal);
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
  if (!/^\d+$/.test(env.ITCH_GAME_ID) || !env.ITCH_API_KEY || !configuredOwner(env)) {
    return new Response(null, { status: 503, headers });
  }

  const channel = policy ? "android-policy" : android ? "android-arm64" : path;
  const tag = android ? `mobile-${android[1]}` : value;
  try {
    const signal = AbortSignal.timeout(5000);
    const resolved = await resolveOwnedGame(env.ITCH_GAME_ID, env, signal);
    if (!resolved) return new Response(null, { status: 404, headers });

    const uploads = await listUploads(resolved.game.id, env, signal);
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

    const location = await resolveDownloadRedirect(upload.build.id, env, signal);
    if (request.method === "HEAD") return new Response(null, { status: 204, headers });
    return new Response(null, { status: 302, headers: { ...headers, Location: location } });
  } catch (error) {
    return respondWithError(error);
  }
}

export async function handleGameRequest(request, env) {
  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean);
  // Supported routes:
  //   /games/:game/uploads
  //   /games/:game/latest
  //   /games/:game/:channel/:tag   (where :tag may be "latest")
  if (
    !["GET", "HEAD"].includes(request.method) ||
    parts[0] !== "games" ||
    (parts.length !== 3 && parts.length !== 4)
  ) {
    return new Response(null, { status: 404, headers });
  }

  const gameSelector = parts[1].toLowerCase();
  if (!slugPattern.test(gameSelector) && !/^\d+$/.test(gameSelector)) {
    return new Response(null, { status: 404, headers });
  }

  const isMetadata = parts.length === 3 && (parts[2] === "uploads" || parts[2] === "latest");
  const channel = parts.length === 4 ? parts[2] : null;
  const tag = parts.length === 4 ? parts[3] : null;
  if (!isMetadata && (!channelPattern.test(channel) || !validGameTag(tag))) {
    return new Response(null, { status: 404, headers });
  }

  if (!env.ITCH_API_KEY || !configuredOwner(env)) {
    return new Response(null, { status: 503, headers });
  }

  try {
    const signal = AbortSignal.timeout(5000);
    const resolved = await resolveOwnedGame(gameSelector, env, signal);
    if (!resolved) return new Response(null, { status: 404, headers });

    const { owner, game } = resolved;
    const rawUploads = await listUploads(game.id, env, signal);
    const uploads = normalizeCompletedUploads(rawUploads);

    if (isMetadata) {
      if (parts[2] === "uploads") {
        const body = JSON.stringify({
          owner,
          game: game.slug,
          game_id: game.id,
          uploads: uploads.map((entry) => ({
            ...entry,
            download_url: `${url.origin}/games/${encodeURIComponent(game.slug)}/${encodeURIComponent(entry.channel)}/${encodeURIComponent(entry.user_version)}`,
          })),
        });
        return new Response(request.method === "HEAD" ? null : body, {
          status: 200,
          headers: jsonHeaders,
        });
      }

      const channels = {};
      for (const entry of uploads) {
        if (entry.channel in channels) continue;
        channels[entry.channel] = {
          ...entry,
          download_url: `${url.origin}/games/${encodeURIComponent(game.slug)}/${encodeURIComponent(entry.channel)}/${encodeURIComponent(entry.user_version)}`,
        };
      }
      const body = JSON.stringify({
        owner,
        game: game.slug,
        game_id: game.id,
        channels,
      });
      return new Response(request.method === "HEAD" ? null : body, {
        status: 200,
        headers: jsonHeaders,
      });
    }

    const match =
      tag === "latest"
        ? uploads.find((entry) => entry.channel === channel)
        : uploads.find((entry) => entry.channel === channel && entry.user_version === tag);
    if (!match) return new Response(null, { status: 404, headers });

    const location = await resolveDownloadRedirect(match.build_id, env, signal);
    if (request.method === "HEAD") return new Response(null, { status: 204, headers });
    return new Response(null, { status: 302, headers: { ...headers, Location: location } });
  } catch (error) {
    return respondWithError(error);
  }
}
