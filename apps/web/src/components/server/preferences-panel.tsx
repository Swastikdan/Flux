/// Server preferences, one settings sidebar entry per `ServerSection`
/// (general, metadata, network, offline, maintenance). These controls only
/// work from the machine running the server; the server enforces that.
import { PageLoader } from "@/components/page-loader";
import { SettingsPage } from "@/components/settings/section";
import { ServerUpdates } from "@/components/server/server-updates";
import {
  ActiveSessionsPanel,
  SystemUsage,
  TrickplayPanel,
} from "@/components/server/activity-panels";
import { Crashes, DiagnosticsLogs } from "@/components/server/diagnostics";
import { OptimizerSettings, TitleRemovalSettings } from "@/components/server/maintenance-settings";
import { OfflineLibrarySettings } from "@/components/server/offline-settings";
import { MetadataPreferences } from "@/components/server/preferences-metadata";
import { NetworkPreferences } from "@/components/server/preferences-network";
import { ResetLocalDataSection } from "@/components/server/preferences-reset";
import { useServerPreferences } from "@/components/server/use-server-preferences";

/** One page of server settings, each its own entry in the settings sidebar. */
export type ServerSection = "general" | "metadata" | "network" | "offline" | "maintenance";

export function ServerPreferencesPanel({ section }: { section: ServerSection }) {
  const prefs = useServerPreferences();
  const { data, isError, isLoading, status } = prefs;

  if (isLoading && !data) return <PageLoader className="min-h-[36vh]" />;

  if (isError || !data) {
    return (
      <div className="rounded-2xl bg-surface p-6 text-center text-sm text-muted">
        Could not load server settings. They are only accessible on the server machine.
      </div>
    );
  }
  const s = data.settings;

  return (
    <SettingsPage>
      {section === "general" && (
        <>
          <SystemUsage />
          <ActiveSessionsPanel />
          <TrickplayPanel />
          <ServerUpdates version={status.data?.version} />
        </>
      )}

      {section === "metadata" && <MetadataPreferences prefs={prefs} data={data} />}

      {!s.localOnly && section === "network" && <NetworkPreferences prefs={prefs} data={data} />}

      {section === "offline" && <OfflineLibrarySettings />}

      {section === "maintenance" && (
        <>
          {!s.directPlayOnly && <OptimizerSettings />}
          <TitleRemovalSettings />
          <ResetLocalDataSection prefs={prefs} />
          <Crashes />
          <DiagnosticsLogs />
        </>
      )}
    </SettingsPage>
  );
}
