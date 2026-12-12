/// Metadata section of the server preferences: TMDB token, metadata
/// language/region, cache upkeep, and community skip markers.
import { RotateCw, Check } from "@keyline-icons/react";
import { Button, ListBox, Select } from "@heroui/react";
import { api, type SettingsResponse } from "@/client";
import { PasswordInput } from "@/components/password-input";
import {
  SettingsCard,
  SettingsNote,
  SettingsPair,
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
  SettingsTag,
} from "@/components/settings/section";
import type { ServerPreferences } from "@/components/server/use-server-preferences";

/** TMDB connection, metadata locale, upkeep actions, and skip-marker settings. */
export function MetadataPreferences({
  prefs,
  data,
}: {
  prefs: ServerPreferences;
  data: SettingsResponse;
}) {
  const {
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
    openMetadataSelect,
    setOpenMetadataSelect,
    save,
    clearCache,
    backfillCerts,
    refreshSkipMarkers,
  } = prefs;
  const s = data.settings;
  const metadataSelects = [
    {
      label: "Metadata language",
      value: s.metadataLanguage,
      options: [
        { value: "en-US", label: "English (US)" },
        { value: "en-GB", label: "English (UK)" },
        { value: "hi-IN", label: "Hindi (India)" },
        { value: "ja-JP", label: "Japanese" },
        { value: "ko-KR", label: "Korean" },
        { value: "fr-FR", label: "French" },
        { value: "es-ES", label: "Spanish" },
      ],
      update: (value: string) => save.mutate({ metadataLanguage: value }),
    },
    {
      label: "Region",
      value: s.metadataRegion,
      options: [
        { value: "US", label: "United States" },
        { value: "IN", label: "India" },
        { value: "GB", label: "United Kingdom" },
        { value: "CA", label: "Canada" },
        { value: "AU", label: "Australia" },
        { value: "JP", label: "Japan" },
      ],
      update: (value: string) => save.mutate({ metadataRegion: value }),
    },
  ];

  return (
    <>
      <SettingsPair>
        <SettingsSection
          title="TMDB"
          description="Matches your files to titles, artwork, and cast."
          action={
            s.hasTmdbToken ? (
              <SettingsTag tone="success">
                <Check size={13} /> Connected ({s.tokenSource})
              </SettingsTag>
            ) : (
              <SettingsTag tone="warning">Token required</SettingsTag>
            )
          }
        >
          <SettingsCard>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setTesting(true);
                try {
                  if (token.trim()) {
                    await api.updateSettings({ tmdbToken: token.trim() });
                    setToken("");
                    void queryClient.invalidateQueries({ queryKey: ["settings"] });
                  }
                  const r = await api.testTmdb();
                  setTest(r);
                } finally {
                  setTesting(false);
                }
              }}
              className="px-5 py-4"
            >
              <p className="text-[13px] font-medium text-foreground">Read access token</p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <PasswordInput
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder={
                    s.hasTmdbToken ? "Replace TMDB token…" : "Paste TMDB read access token…"
                  }
                  aria-label="TMDB read access token"
                  fullWidth
                  wrapperClassName="min-w-0 flex-1"
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="secondary"
                  isDisabled={testing}
                  className="sm:self-center"
                >
                  {testing && <RotateCw size={14} className="animate-spin" />}
                  {testing ? "Testing…" : token.trim() ? "Save and test" : "Test connection"}
                </Button>
              </div>
              {test && (
                <SettingsNote tone={test.ok ? "success" : "danger"} className="mt-2">
                  {test.message}
                </SettingsNote>
              )}
            </form>
            {metadataSelects.map((setting) => {
              const options = setting.options.some((option) => option.value === setting.value)
                ? setting.options
                : [{ value: setting.value, label: setting.value }, ...setting.options];
              return (
                <SettingsRow key={setting.label} label={setting.label} wide>
                  <Select
                    aria-label={setting.label}
                    selectedKey={setting.value}
                    isOpen={openMetadataSelect === setting.label}
                    onOpenChange={(open) => setOpenMetadataSelect(open ? setting.label : null)}
                    onSelectionChange={(key) => {
                      setOpenMetadataSelect(null);
                      setting.update(String(key));
                    }}
                    className="w-full"
                  >
                    <Select.Trigger>
                      <Select.Value />
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        {options.map((option) => (
                          <ListBox.Item
                            key={option.value}
                            id={option.value}
                            textValue={option.label}
                          >
                            {option.label}
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                        ))}
                      </ListBox>
                    </Select.Popover>
                  </Select>
                </SettingsRow>
              );
            })}
          </SettingsCard>
        </SettingsSection>

        <SettingsSection title="Upkeep">
          <SettingsCard>
            <SettingsRow
              label="Clear TMDB cache"
              description={
                cacheMessage ?? "Fetches fresh data next time. Your library and artwork stay."
              }
            >
              <Button
                size="sm"
                variant="secondary"
                onPress={() => clearCache.mutate()}
                isDisabled={clearCache.isPending}
              >
                {clearCache.isPending && <RotateCw size={14} className="animate-spin" />}
                {clearCache.isPending ? "Clearing…" : "Clear cache"}
              </Button>
            </SettingsRow>
            <SettingsRow
              label="Backfill age ratings"
              description={
                certMessage ??
                "Parental controls need ratings for titles matched before they were stored."
              }
            >
              <Button
                size="sm"
                variant="secondary"
                onPress={() => backfillCerts.mutate()}
                isDisabled={backfillCerts.isPending}
              >
                {backfillCerts.isPending && <RotateCw size={14} className="animate-spin" />}
                {backfillCerts.isPending ? "Checking…" : "Backfill"}
              </Button>
            </SettingsRow>
          </SettingsCard>
        </SettingsSection>
      </SettingsPair>

      <SettingsSection
        title="Skip intros and credits"
        description="Markers come from IntroDB, matched by IMDb ID and episode number."
      >
        <SettingsCard>
          <SettingsRow label="Use community skip markers">
            <SettingsSwitch
              label="Use community skip markers"
              isSelected={s.skipSegmentsEnabled}
              onChange={(isSelected) => save.mutate({ skipSegmentsEnabled: isSelected })}
            />
          </SettingsRow>
          <SettingsRow
            label="Refresh markers"
            description={skipMessage ?? "Markers also refresh when an episode plays."}
          >
            <Button
              size="sm"
              variant="secondary"
              isDisabled={!s.skipSegmentsEnabled || refreshSkipMarkers.isPending}
              onPress={() => refreshSkipMarkers.mutate()}
            >
              {refreshSkipMarkers.isPending && <RotateCw size={14} className="animate-spin" />}
              {refreshSkipMarkers.isPending ? "Refreshing…" : "Refresh now"}
            </Button>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </>
  );
}
