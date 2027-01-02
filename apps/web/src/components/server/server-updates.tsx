import { useQuery } from "@tanstack/react-query";
import { Button, buttonVariants } from "@heroui/react";
import { SettingsCard, SettingsRow, SettingsSection } from "@/components/settings/section";

const repository = "Swastikdan/Flux";
const github = `https://github.com/${repository}/releases/download`;
const installer = /^Flux-Server-\d+\.\d+\.\d+-mac-arm64\.dmg$/;
const archive = /^flux-server-(macos-arm64|linux-x64)\.tar\.gz$/;

type Release = {
  tag_name: string;
  body: string | null;
  assets: { name: string; browser_download_url: string }[];
  draft: boolean;
  prerelease: boolean;
};

function serverNotes(body: string) {
  const lines: string[] = [];
  let selected = false;
  for (const line of body.split("\n")) {
    if (line.startsWith("### ")) {
      selected = line.trim() === "### Server and web player";
      continue;
    }
    const text = line.trim();
    if (selected && text && text.toLowerCase() !== "what's new" && !text.startsWith("- `"))
      lines.push(text);
  }
  return lines.join("\n").trim() || body.trim();
}

async function latestServerRelease() {
  let endpoint: string | undefined =
    `https://api.github.com/repos/${repository}/releases?per_page=50`;
  while (endpoint) {
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(8_000) });
    if (!response.ok)
      throw Error("Could not check GitHub for updates. Check your internet connection and try again.");
    const releases: Release[] = await response.json();
    for (const release of releases) {
      const match = /^v(\d+\.\d+\.\d+)-build\.\d+$/.exec(release.tag_name);
      if (!match || release.draft || release.prerelease) continue;
      const assets = release.assets.filter(
        ({ name, browser_download_url }) =>
          (installer.test(name) || archive.test(name)) &&
          browser_download_url === `${github}/${release.tag_name}/${name}`,
      );
      if (assets.length)
        return {
          tag: release.tag_name,
          version: match[1],
          assets,
          notes: serverNotes(release.body ?? ""),
        };
    }
    endpoint = response.headers.get("Link")?.match(/<([^>]+)>; rel="next"/)?.[1];
  }
  return null;
}

function newerThan(candidate: string, installed: string) {
  const current = installed.split(".").map(Number);
  const comparison = candidate
    .split(".")
    .map((part, index) => Number(part) - (current[index] ?? 0));
  return (comparison.find((difference) => difference !== 0) ?? 0) > 0;
}

async function downloadArchive(tag: string, asset: Release["assets"][number]) {
  const origin = import.meta.env.VITE_FLUX_ITCH_DOWNLOAD_ORIGIN?.replace(/\/$/, "");
  const channel = installer.test(asset.name)
    ? "server-mac-app"
    : asset.name.replace(/^flux-server-|\.tar\.gz$/g, "");
  const mirror =
    origin && `${origin}/${channel.startsWith("server-") ? channel : `server-${channel}`}/${tag}`;
  if (mirror) {
    try {
      const response = await fetch(mirror, { method: "HEAD", signal: AbortSignal.timeout(6000) });
      if (response.status === 204) {
        window.location.assign(mirror);
        return;
      }
    } catch {
      /* A missing mirror falls back to the GitHub asset. */
    }
  }
  window.location.assign(asset.browser_download_url);
}

export function ServerUpdates({ version }: { version?: string }) {
  const release = useQuery({
    queryKey: ["server-release"],
    queryFn: latestServerRelease,
    enabled: false,
    retry: false,
  });
  const available =
    version && release.data && newerThan(release.data.version, version) ? release.data : null;
  return (
    <SettingsSection title="Updates">
      <SettingsCard>
        <SettingsRow
          label={version ? `Flux Server ${version}` : "Flux Server"}
          description={
            release.isError
              ? "Could not check GitHub for updates. Check your internet connection and try again."
              : available
                ? `Version ${available.version} is available.`
                : release.isSuccess
                  ? "Up to date."
                  : undefined
          }
        >
          <Button
            size="sm"
            variant="secondary"
            isDisabled={release.isFetching || !version}
            onPress={() => void release.refetch()}
          >
            {release.isFetching ? "Checking…" : "Check for updates"}
          </Button>
        </SettingsRow>
        {available?.notes && (
          <div className="px-5 py-4">
            <p className="text-[13px] font-medium text-foreground">What&apos;s new</p>
            <p className="mt-1 max-h-32 max-w-prose overflow-y-auto whitespace-pre-line text-[12px] leading-relaxed text-muted">
              {available.notes}
            </p>
          </div>
        )}
        {available?.assets.map((asset) => (
          <SettingsRow
            key={asset.name}
            label={<span className="font-mono text-[12px]">{asset.name}</span>}
          >
            <a
              className={buttonVariants({ size: "sm", variant: "ghost" })}
              href={asset.browser_download_url}
            >
              Download from GitHub
            </a>
            <Button
              size="sm"
              variant="primary"
              onPress={() => void downloadArchive(available.tag, asset)}
            >
              Download archive
            </Button>
          </SettingsRow>
        ))}
      </SettingsCard>
    </SettingsSection>
  );
}
