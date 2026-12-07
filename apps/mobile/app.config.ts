import type { ExpoConfig } from "expo/config";
import { encodeVersionCode } from "./src/shared/lib/build-version.ts";
import packageInfo from "./package.json";
// Config evaluation runs in Node; the app's tsconfig has no Node types.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs = require("fs") as {
  existsSync(path: string): boolean;
  readFileSync(path: string, encoding: "utf8"): string;
};

/**
 * The repository's ignored root `.env` supplies the bundled TMDB token for
 * local and release builds, so people never paste a key into the app.
 */
function rootEnv(key: string): string | undefined {
  const file = [`${process.cwd()}/../../.env`, `${process.cwd()}/.env`]
    .find((candidate) => fs.existsSync(candidate) && !candidate.endsWith("/mobile/.env"));
  if (!file) return undefined;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match?.[1] === key) return match[2]!.replace(/^["']|["']$/g, "").trim() || undefined;
  }
  return undefined;
}
const version = process.env.FLUX_MOBILE_VERSION || packageInfo.version;
const projectId = process.env.FLUX_EXPO_PROJECT_ID;
const runtimeVersion = process.env.FLUX_ANDROID_RUNTIME;
const updateChannel = process.env.FLUX_EXPO_UPDATE_CHANNEL || "production";
const tmdbToken =
  process.env.EXPO_PUBLIC_TMDB_TOKEN ||
  process.env.TMDB_TOKEN ||
  process.env.TMDB_ACCESS_TOKEN ||
  process.env.VITE_PUBLIC_TMDB_ACCESS_TOKEN ||
  rootEnv("TMDB_TOKEN") ||
  rootEnv("VITE_PUBLIC_TMDB_ACCESS_TOKEN") ||
  "";
if (process.env.EAS_BUILD === "true" && !tmdbToken.trim()) {
  throw new Error(
    "EAS builds require TMDB_TOKEN or EXPO_PUBLIC_TMDB_TOKEN in their build environment.",
  );
}
const config: ExpoConfig = {
  name: "Flux Legacy",
  slug: "flux-mobile",
  version,
  platforms: ["android"],
  experiments: { reactCompiler: true },
  scheme: "flux-mobile",
  userInterfaceStyle: "automatic",
  icon: "../../build/icon.png",
  backgroundColor: "#f5f5f5",
  orientation: "default",
  ...(projectId ? {
    runtimeVersion,
    updates: {
      url: `https://u.expo.dev/${projectId}`,
      requestHeaders: { "expo-channel-name": updateChannel },
      checkAutomatically: "NEVER" as const,
    },
  } : { updates: { enabled: false } }),
  android: {
    package: "app.flux.mobile",
    versionCode: encodeVersionCode(2000, version),
    allowBackup: false,
    permissions: ["android.permission.REQUEST_INSTALL_PACKAGES"],
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-foreground.png",
      backgroundColor: "#0485F7",
      monochromeImage: "./assets/adaptive-monochrome.png",
    },
    blockedPermissions: [
      "android.permission.READ_EXTERNAL_STORAGE",
      "android.permission.WRITE_EXTERNAL_STORAGE",
      "android.permission.SYSTEM_ALERT_WINDOW",
    ],
  },
  extra: {
    tmdbToken,
    // Optional default Flux Sync backend shown on the sync settings page.
    syncUrl: process.env.FLUX_SYNC_URL?.trim() || undefined,
    ...(projectId ? { eas: { projectId } } : {}),
  },
  plugins: [
    "expo-router",
    "../../scripts/native/with-shared-build-inputs.cjs",
    "../../scripts/native/with-open-source-licenses.cjs",
    "../../scripts/native/with-server-certificates.cjs",
    "../../scripts/native/with-gradle-jvmargs.cjs",
    "../../scripts/native/with-release-optimizations.cjs",
    "expo-sqlite",
    [
      "expo-splash-screen",
      {
        image: "./assets/splash-icon.png",
        backgroundColor: "#f5f5f5",
        dark: { backgroundColor: "#060607" },
        imageWidth: 132,
      },
    ],
    [
      "expo-video",
      { supportsPictureInPicture: true, supportsBackgroundPlayback: true },
    ],
    "expo-secure-store",
    "expo-font",
    "expo-screen-orientation",
  ],
};
export default config;
