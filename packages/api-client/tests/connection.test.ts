import { expect, test } from "bun:test";
import {
  connectionClient,
  downloadPath,
  nativePlayPath,
  normalizeServerAddress,
  routes,
} from "../src/contracts/connection";

test("default to TLS outside loopback and retain reverse proxy prefixes", () => {
  expect(normalizeServerAddress("127.0.0.1:8765")).toBe("http://127.0.0.1:8765");
  expect(normalizeServerAddress("[::1]:8765")).toBe("http://[::1]:8765");
  expect(normalizeServerAddress("localhost.example.org")).toBe("https://localhost.example.org");
  expect(normalizeServerAddress("192.168.1.10:8766")).toBe("https://192.168.1.10:8766");
  expect(normalizeServerAddress("https://host/flux/?q=1")).toBe("https://host/flux");
  for (const value of ["", "ftp://host", "https://user:pass@host", "bad host", "http://"])
    expect(() => normalizeServerAddress(value)).toThrow();
});

test("browser and native bridges send the same server requests", async () => {
  const client = connectionClient(async (path, init) => ({ path, ...init }));
  expect(await client.status()).toMatchObject({ path: "/api/server/status", method: "GET" });
  expect(await client.account(routes.pair, { code: "123456" })).toMatchObject({
    path: "/api/auth/pair",
    method: "POST",
    body: '{"code":"123456"}',
  });
  expect((await client.account(routes.login, {})).path).toBe("/api/auth/login");
  expect(nativePlayPath(42)).toBe("/api/play/42?native=1");
  expect(downloadPath(42)).toBe("/api/download/42");
});
