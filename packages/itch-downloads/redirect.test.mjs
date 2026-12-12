import { expect, test } from "bun:test";
import redirect from "./redirect.mjs";

const request = (path, method = "GET") =>
  redirect.fetch(new Request("https://flux-itch-downloads.swastik.workers.dev" + path, { method }));

test("redirects the retired host to the canonical site", async () => {
  const response = await request("/docs");
  expect(response.status).toBe(301);
  expect(response.headers.get("location")).toBe("https://flux.swastik.workers.dev/docs");
});

test("keeps download paths and query strings working", async () => {
  const response = await request("/mac-arm64/v0.0.16-build.2023?source=old");
  expect(response.headers.get("location")).toBe(
    "https://flux.swastik.workers.dev/mac-arm64/v0.0.16-build.2023?source=old",
  );
  expect((await request("/docs", "HEAD")).status).toBe(301);
  expect((await request("/docs", "POST")).status).toBe(308);
});
