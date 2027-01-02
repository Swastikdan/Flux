/// State and mutations behind the server preferences panel.
///
/// The panel calls this once and hands the result to each section, so the
/// state survives switching sidebar sections exactly as it did when every
/// section lived in one component.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/client";
import { queries } from "@/queries";

export type ServerPreferences = ReturnType<typeof useServerPreferences>;

export function useServerPreferences() {
  const { data, isError, isLoading } = useQuery(queries.settings());
  const status = useQuery({
    ...queries.serverStatus(),
    // Keep the polled uptime counter out of this large settings panel.
    select: (data) => ({
      port: data.port,
      bind: data.bind,
      restartRequired: data.restartRequired,
      lanUrls: data.lanUrls,
      version: data.version,
    }),
  });
  const playbackDiagnostics = useQuery(queries.playbackDiagnostics());
  const queryClient = useQueryClient();
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [token, setToken] = useState("");
  const [cacheMessage, setCacheMessage] = useState<string | null>(null);
  const [certMessage, setCertMessage] = useState<string | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetPhrase, setResetPhrase] = useState("");
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [openMetadataSelect, setOpenMetadataSelect] = useState<string | null>(null);
  const [skipMessage, setSkipMessage] = useState<string | null>(null);
  const copyLanUrl = (url: string) => {
    void navigator.clipboard
      .writeText(url)
      .then(() => {
        setCopiedUrl(url);
        window.setTimeout(() => setCopiedUrl((cur) => (cur === url ? null : cur)), 1500);
      })
      .catch(() => {
        /* clipboard permission denied */
      });
  };

  const save = useMutation({
    mutationFn: api.updateSettings,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      // Bind changes only apply on restart; refresh status so the hint appears.
      void queryClient.invalidateQueries({ queryKey: ["server-status"] });
    },
  });

  const clearCache = useMutation({
    mutationFn: api.clearTmdbCache,
    onSuccess: ({ removed }) =>
      setCacheMessage(`Cleared ${removed} cached TMDB response${removed === 1 ? "" : "s"}.`),
  });

  const backfillCerts = useMutation({
    mutationFn: () => api.backfillCertifications(250),
    onSuccess: ({ checked, updated }) => {
      setCertMessage(
        checked === 0
          ? "Every title already has an age rating."
          : `Checked ${checked} title${checked === 1 ? "" : "s"}; filled ${updated} age rating${updated === 1 ? "" : "s"}.`,
      );
      void queryClient.invalidateQueries({ queryKey: ["items"] });
      void queryClient.invalidateQueries({ queryKey: ["home"] });
      void queryClient.invalidateQueries({ queryKey: ["title"] });
    },
    onError: () =>
      setCertMessage("Could not fetch age ratings. Check the TMDB token and server log."),
  });

  const refreshSkipMarkers = useMutation({
    mutationFn: api.refreshSkipSegments,
    onSuccess: ({ checked, found }) => {
      setSkipMessage(
        checked === 0
          ? "Skip markers are already up to date."
          : `Checked ${checked} title${checked === 1 ? "" : "s"}; found markers for ${found}.`,
      );
      void queryClient.invalidateQueries({ queryKey: ["skip-segments"] });
    },
    onError: () => setSkipMessage("Could not refresh skip markers. Check the server log."),
  });

  const resetLocalData = useMutation({
    mutationFn: api.resetLocalData,
    onSuccess: async ({ libraries, files, titles }) => {
      setResetOpen(false);
      setResetPhrase("");
      setResetMessage(
        `Reset complete. Cleared ${titles} ${titles === 1 ? "title" : "titles"} and ${files} ${files === 1 ? "file" : "files"}. Kept ${libraries} ${libraries === 1 ? "library" : "libraries"}; rescan to rebuild the catalog.`,
      );
      await queryClient.invalidateQueries();
    },
  });

  return {
    data,
    isError,
    isLoading,
    status,
    playbackDiagnostics,
    queryClient,
    test,
    setTest,
    testing,
    setTesting,
    token,
    setToken,
    cacheMessage,
    certMessage,
    skipMessage,
    resetOpen,
    setResetOpen,
    resetPhrase,
    setResetPhrase,
    resetMessage,
    copiedUrl,
    copyLanUrl,
    openMetadataSelect,
    setOpenMetadataSelect,
    save,
    clearCache,
    backfillCerts,
    refreshSkipMarkers,
    resetLocalData,
  };
}
