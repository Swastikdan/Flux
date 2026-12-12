import { afterEach, expect, test } from "bun:test";
import { download, latestVersions } from "./worker.mjs";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const env = { ITCH_GAME_ID: "42", ITCH_API_KEY: "test-key" };
const tag = "v0.0.17-build.2024";
const location = "https://cdn.example.org/file";
const request = (path, method = "GET") =>
  download(new Request("https://example.org/" + path, { method }), env);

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
    const calls = [];
    globalThis.fetch = async (url) => {
      const pathname = new URL(url).pathname;
      calls.push(pathname);
      return pathname.endsWith("/uploads")
        ? Response.json({ uploads: [upload] })
        : Response.redirect(location);
    };
    const response = await request(path);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(location);
    expect(calls).toEqual(["/games/42/uploads", "/builds/12/download/unpacked/default"]);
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
  globalThis.fetch = async () =>
    Response.json({
      uploads: [tag, "v0.0.16-build.2023", "<script>", "v0.0.18-build.2025"].map(
        (user_version, id) => ({
          channel_name: "mac-arm64",
          build: { id, state: id === 3 ? "started" : "completed", user_version },
        }),
      ),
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
