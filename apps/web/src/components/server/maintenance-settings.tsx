/// Maintenance settings: the playback optimizer cache and what happens to
/// original files when a title is removed.
import { useState, useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { api } from "@/client";
import { queries } from "@/queries";
import { clampPercent, formatBytes } from "@/lib/format";
import { Button, Input, ListBox, Select } from "@heroui/react";
import {
  SettingsCard,
  SettingsNote,
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
} from "@/components/settings/section";

export function OptimizerSettings() {
  const { data } = useQuery(queries.optimizer());
  const { data: settingsData } = useQuery(queries.settings());
  const queryClient = useQueryClient();
  const [cap, setCap] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const cacheLimit = settingsData?.settings.optimizeMaxCacheGb;

  useEffect(() => {
    if (cacheLimit != null) setCap(String(cacheLimit));
  }, [cacheLimit]);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["optimizer"] });
    void queryClient.invalidateQueries({ queryKey: ["server-status"] });
  };

  const save = useMutation({
    mutationFn: api.updateSettings,
    onSuccess: (_result, patch) => {
      refresh();
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      if ("prepareBeforePlaying" in patch) {
        void queryClient.invalidateQueries({ queryKey: ["play"] });
      }
    },
  });

  const clear = useMutation({ mutationFn: api.clearOptimizationCache, onSuccess: refresh });
  const resume = useMutation({ mutationFn: api.resumeOptimization, onSuccess: refresh });
  const limit = Number(cap);
  return (
    <SettingsSection
      title="Playback cache"
      description="Prepared copies of files that cannot play directly."
    >
      <SettingsCard>
        <SettingsRow
          label="Prepare before playing"
          description="Wait for a prepared copy instead of converting live."
        >
          <SettingsSwitch
            label="Prepare before playing"
            isSelected={settingsData?.settings.prepareBeforePlaying ?? false}
            isDisabled={!settingsData || save.isPending}
            onChange={(prepareBeforePlaying) => save.mutate({ prepareBeforePlaying })}
          />
        </SettingsRow>
        <SettingsRow
          label="Hardware acceleration"
          description="Convert on the GPU when this machine has one."
        >
          <SettingsSwitch
            label="Hardware acceleration"
            isSelected={settingsData?.settings.hardwareAcceleration ?? true}
            isDisabled={!settingsData || save.isPending}
            onChange={(hardwareAcceleration) => save.mutate({ hardwareAcceleration })}
          />
        </SettingsRow>
        <SettingsRow label="Conversion speed" wide>
          <Select
            aria-label="Conversion speed"
            selectedKey={settingsData?.settings.transcodeProfile ?? "balanced"}
            onSelectionChange={(key) => save.mutate({ transcodeProfile: String(key) })}
            isDisabled={!settingsData || save.isPending}
            className="w-full"
          >
            <Select.Trigger>
              <Select.Value />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                {[
                  { value: "efficiency", label: "Energy saver" },
                  { value: "balanced", label: "Balanced" },
                  { value: "performance", label: "Maximum performance" },
                ].map((opt) => (
                  <ListBox.Item key={opt.value} id={opt.value} textValue={opt.label}>
                    {opt.label}
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
        </SettingsRow>
        <SettingsRow
          label="Cached copies"
          description={
            data
              ? `${formatBytes(data.cacheBytes)}${data.running && data.current ? `, preparing ${clampPercent(data.current.progress * 100)}%` : ""}`
              : "…"
          }
        >
          {data?.manuallyPaused && (
            <Button
              size="sm"
              variant="secondary"
              onPress={() => resume.mutate()}
              isDisabled={resume.isPending}
            >
              Resume preparation
            </Button>
          )}
          <Button
            size="sm"
            variant="danger-soft"
            isDisabled={clear.isPending || data?.running}
            onPress={() => setConfirmClear(true)}
          >
            Clear cache
          </Button>
        </SettingsRow>
        <SettingsRow label="Cache size limit">
          <Input
            type="number"
            min={1}
            aria-label="Cache size limit in GB"
            value={cap}
            onChange={(event) => setCap(event.target.value)}
            className="w-24"
          />
          <span className="text-[12px] text-muted">GB</span>
          <Button
            size="sm"
            variant="secondary"
            isDisabled={
              !Number.isInteger(limit) || limit < 1 || limit === cacheLimit || save.isPending
            }
            onPress={() => save.mutate({ optimizeMaxCacheGb: limit })}
          >
            Save limit
          </Button>
        </SettingsRow>
      </SettingsCard>
      {save.isError && <SettingsNote tone="danger">{save.error.message}</SettingsNote>}
      {clear.isError && <SettingsNote tone="danger">{clear.error.message}</SettingsNote>}
      {clear.isSuccess && <SettingsNote>Playback cache cleared.</SettingsNote>}
      <ConfirmDialog
        isOpen={confirmClear}
        onOpenChange={setConfirmClear}
        title="Clear playback cache?"
        body="Prepared copies are deleted. Files will be prepared again when needed."
        confirmLabel="Clear cache"
        onConfirm={() => {
          setConfirmClear(false);
          clear.mutate();
        }}
      />
    </SettingsSection>
  );
}

export function TitleRemovalSettings() {
  const { data } = useQuery(queries.settings());
  const queryClient = useQueryClient();
  const moveToTrash = data?.settings.moveOriginalsToTrash ?? true;
  const save = useMutation({
    mutationFn: api.updateSettings,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["settings"] }),
  });
  return (
    <SettingsSection title="Removing titles">
      <SettingsCard>
        <SettingsRow
          label="Move removed files to the Trash"
          description={
            <>
              Uses the system Trash or a hidden <code className="font-mono">.flux/trash</code>{" "}
              folder. Off deletes permanently.
            </>
          }
        >
          <SettingsSwitch
            label="Move removed files to the Trash"
            isSelected={moveToTrash}
            onChange={(isSelected) => save.mutate({ moveOriginalsToTrash: isSelected })}
          />
        </SettingsRow>
      </SettingsCard>
      {save.isError && <SettingsNote tone="danger">{save.error.message}</SettingsNote>}
    </SettingsSection>
  );
}
