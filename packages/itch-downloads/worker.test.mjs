import { afterEach, expect, test } from "bun:test";
import { clearOwnerCache, download, handleGameRequest, latestVersions } from "./worker.mjs";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  clearOwnerCache();
});

const OWNER = "swastik-git-dev";
const OWNER_HANDLE = "swastik_git_dev";
const OWNER_ID = 20221480;
const env = {
  ITCH_GAME_ID: "42",
  ITCH_API_KEY: "test-key",
  ITCH_OWNER: OWNER,
  ITCH_OWNER_ID: String(OWNER_ID),
};
const tag = "v0.0.17-build.2024";
const location = "https://cdn.example.org/file";
const request = (path, method = "GET") =>
  download(new Request("https://example.org/" + path, { method }), env);
const gameRequest = (path, method = "GET") =>
  handleGameRequest(new Request("https://example.org/" + path, { method }), env);

const ownedGames = [
  {
    id: 42,
    title: "Flux",
    url: `https://${OWNER}.itch.io/flux`,
    user: { id: OWNER_ID, username: OWNER_HANDLE, url: `https://${OWNER}.itch.io` },
  },
  {
    id: 5671623,
    title: "Lightspeed",
    url: `https://${OWNER}.itch.io/lightspeed`,
    user: { id: OWNER_ID, username: OWNER_HANDLE, url: `https://${OWNER}.itch.io` },
  },
  // Collaborator game belonging to another account must be ignored.
  {
    id: 999,
    title: "Other",
    url: "https://other-dev.itch.io/other",
    user: { id: 202, username: "other_dev", url: "https://other-dev.itch.io" },
  },
  // Same hostname claim but mismatched user.id must be ignored.
  {
    id: 888,
    title: "Spoof",
    url: `https://${OWNER}.itch.io/spoof`,
    user: { id: 303, username: OWNER_HANDLE, url: `https://${OWNER}.itch.io` },
  },
];

function mockItch({
  profile = { user: { id: OWNER_ID, username: OWNER_HANDLE, url: `https://${OWNER}.itch.io` } },
  games = ownedGames,
  uploadsByGame = {},
} = {}) {
  const calls = [];
  globalThis.fetch = async (url) => {
    const pathname = new URL(url).pathname;
    calls.push(pathname);
    if (pathname === "/profile") return Response.json(profile);
    if (pathname === "/profile/games") return Response.json({ games });
    const uploadsMatch = /^\/games\/(\d+)\/uploads$/.exec(pathname);
    if (uploadsMatch) {
      return Response.json({ uploads: uploadsByGame[uploadsMatch[1]] ?? [] });
    }
    return Response.redirect(location);
  };
  return calls;
}

for (const channel of [
  "android-phone-arm64",
  "mac-arm64",
  "server-mac-app",
  "server-macos-arm64",
  "server-linux-x64",
  "android-arm64",
  "android-policy",
]) {
  test(channel, async () => {
    const legacy = channel === "android-arm64" || channel === "android-policy";
    const path = legacy
      ? channel === "android-policy"
        ? "android/mobile-update.json"
        : "android/Flux-mobile-v0.0.17-Android.apk"
      : channel + "/" + tag;
    const upload = {
      channel_name: channel,
      build: { id: 12, state: "completed", user_version: legacy ? "mobile-v0.0.17" : tag },
    };
    const calls = mockItch({ uploadsByGame: { 42: [upload] } });
    const response = await request(path);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(location);
    expect(calls).toEqual([
      "/profile",
      "/profile/games",
      "/games/42/uploads",
      "/builds/12/download/unpacked/default",
    ]);
    expect((await request(path, "HEAD")).status).toBe(204);
  });
}

test("rejects unknown releases and methods before lookup", async () => {
  expect((await request("android-phone-arm64/latest")).status).toBe(404);
  expect((await request("mac-arm64/" + tag, "POST")).status).toBe(404);
});

test("returns 503 when itch.io is not configured", async () => {
  const response = await download(new Request("https://example.org/mac-arm64/" + tag), {
    ITCH_GAME_ID: "",
    ITCH_API_KEY: "",
  });
  expect(response.status).toBe(503);
});

test("latestVersions uses the newest completed, validated build", async () => {
  mockItch({
    uploadsByGame: {
      42: [tag, "v0.0.16-build.2023", "<script>", "v0.0.18-build.2025"].map((user_version, id) => ({
        channel_name: "mac-arm64",
        build: { id, state: id === 3 ? "started" : "completed", user_version },
      })),
    },
  });
  const versions = await latestVersions(env);
  expect(versions.get("mac-arm64")).toBe(tag);
  expect(versions.has("linux-x64")).toBe(false);
});

test("latestVersions falls back to an empty list when itch.io fails", async () => {
  globalThis.fetch = async () => {
    throw Error("offline");
  };
  expect((await latestVersions(env)).size).toBe(0);
});

test("serves reusable uploads, latest, and redirects for lightspeed", async () => {
  const uploads = [
    {
      channel_name: "macos-arm64",
      build: { id: 10, state: "completed", user_version: "v0.0.4-build.4" },
    },
    {
      channel_name: "macos-arm64",
      build: { id: 11, state: "completed", user_version: "v0.0.5-build.5" },
    },
    {
      channel_name: "macos-arm64",
      build: { id: 12, state: "processing", user_version: "v0.0.6-build.6" },
    },
    {
      channel_name: "update-manifest",
      build: { id: 20, state: "completed", user_version: "v0.0.5-build.5" },
    },
    {
      channel_name: "android",
      build: { id: 30, state: "completed", user_version: "v0.0.5-build.5" },
    },
  ];
  mockItch({ uploadsByGame: { 5671623: uploads } });

  const uploadsResp = await gameRequest("games/lightspeed/uploads");
  expect(uploadsResp.status).toBe(200);
  const uploadsJson = await uploadsResp.json();
  expect(uploadsJson.owner).toBe(OWNER);
  expect(uploadsJson.game).toBe("lightspeed");
  expect(uploadsJson.game_id).toBe(5671623);
  expect(uploadsJson.uploads.map((u) => u.build_id)).toEqual([30, 20, 11, 10]);

  const latestResp = await gameRequest("games/lightspeed/latest");
  expect(latestResp.status).toBe(200);
  const latestJson = await latestResp.json();
  expect(latestJson.channels["macos-arm64"].user_version).toBe("v0.0.5-build.5");
  expect(latestJson.channels["update-manifest"].build_id).toBe(20);
  expect(latestJson.channels["macos-arm64"].download_url).toBe(
    "https://example.org/games/lightspeed/macos-arm64/v0.0.5-build.5",
  );

  const dlLatest = await gameRequest("games/lightspeed/update-manifest/latest");
  expect(dlLatest.status).toBe(302);
  expect(dlLatest.headers.get("location")).toBe(location);

  const dlPinned = await gameRequest("games/lightspeed/macos-arm64/v0.0.4-build.4");
  expect(dlPinned.status).toBe(302);
  expect((await gameRequest("games/lightspeed/macos-arm64/latest", "HEAD")).status).toBe(204);
});

test("rejects games owned by other itch.io accounts", async () => {
  const calls = mockItch({
    uploadsByGame: {
      999: [
        {
          channel_name: "macos-arm64",
          build: { id: 1, state: "completed", user_version: "v1.0.0-build.1" },
        },
      ],
      888: [
        {
          channel_name: "macos-arm64",
          build: { id: 2, state: "completed", user_version: "v1.0.0-build.1" },
        },
      ],
    },
  });
  expect((await gameRequest("games/other/latest")).status).toBe(404);
  expect((await gameRequest("games/999/macos-arm64/latest")).status).toBe(404);
  expect((await gameRequest("games/spoof/latest")).status).toBe(404);
  expect((await gameRequest("games/888/uploads")).status).toBe(404);
  expect(calls.filter((c) => c.includes("/uploads"))).toEqual([]);
});

test("fails closed with 403 when API key belongs to a different itch.io account", async () => {
  const calls = mockItch({
    profile: { user: { id: 777, username: "someone-else" } },
  });
  expect((await gameRequest("games/lightspeed/latest")).status).toBe(403);
  expect((await request("mac-arm64/" + tag)).status).toBe(403);
  expect(calls).toEqual(["/profile", "/profile"]);
});
