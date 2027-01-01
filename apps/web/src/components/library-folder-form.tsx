import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@heroui/react";
import type { LibrarySettings } from "@flux/api-client";
import { SettingsSwitch } from "@/components/settings/section";
import { api, type LibraryItem } from "@/client";
import { LibraryFolders } from "@/components/library-form/library-folders";
import {
  DEFAULT_NAMES,
  LANGUAGE_OPTIONS,
  isMediaType,
  type MediaType,
} from "@/components/library-form/options";

const fieldClass =
  "mt-2 block h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-foreground focus-visible:outline-2 focus-visible:outline-accent";

const countries = new Intl.DisplayNames(["en"], { type: "region" });
const countryOptions = LANGUAGE_OPTIONS.map(([locale]) => {
  const country = locale.slice(-2);
  return [country, countries.of(country) ?? country] as const;
}).sort((a, b) => a[1].localeCompare(b[1]));

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly (readonly [string, string])[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="block font-medium">
      {label}
      <select
        className={fieldClass}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
        {!options.some(([key]) => key === value) && <option value={value}>{value}</option>}
      </select>
    </label>
  );
}

export function LibraryFolderForm({
  onComplete,
  completeLabel,
  initialLibrary,
  defaultType = "movies",
}: {
  onComplete: () => void;
  completeLabel: string;
  initialLibrary?: LibraryItem;
  defaultType?: MediaType;
}) {
  const queryClient = useQueryClient();
  const [type, setType] = useState<MediaType>(
    isMediaType(initialLibrary?.type) ? initialLibrary.type : defaultType,
  );
  const [name, setName] = useState(initialLibrary?.name ?? DEFAULT_NAMES[type]);
  const [language, setLanguage] = useState(initialLibrary?.language ?? "en-US");
  const [picked, setPicked] = useState<string[]>(initialLibrary?.paths ?? []);

  const [settings, setSettings] = useState<LibrarySettings>({
    certificationCountry: "",
    imageLanguage: "",
    excludeFromSearch: false,
    mergeFolders: false,
    scanMode: "default",
    sampleMb: 0,
    plexIgnore: false,
    multiPart: false,
    ...initialLibrary?.settings,
  });

  function toggle(
    key: "excludeFromSearch" | "mergeFolders" | "plexIgnore" | "multiPart",
    label: string,
  ) {
    return (
      <div className="flex items-center justify-between gap-4 font-medium">
        {label}
        <SettingsSwitch
          label={label}
          isSelected={settings[key]}
          onChange={(selected) => setSettings({ ...settings, [key]: selected })}
        />
      </div>
    );
  }

  const submit = useMutation({
    mutationFn: (): Promise<{ id: number } | { ok: true }> => {
      return initialLibrary
        ? api.updateLibrary(initialLibrary.id, {
            name: name.trim(),
            type,
            paths: picked,
            language,
            settings,
          })
        : api.createLibrary(name.trim(), type, picked, language, settings);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["libraries"] });
      await queryClient.invalidateQueries({ queryKey: ["server-status"] });
      await queryClient.invalidateQueries({ queryKey: ["home"] });
      await queryClient.invalidateQueries({ queryKey: ["items"] });
      await queryClient.invalidateQueries({ queryKey: ["search"] });
      onComplete();
    },
  });

  const canSubmit = Boolean(name.trim()) && picked.length > 0 && !submit.isPending;
  return (
    <form
      className="space-y-6 text-sm text-foreground"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit) submit.mutate();
      }}
    >
      <label className="block font-medium">
        Content type
        <select
          className={fieldClass}
          value={type}
          onChange={(event) => {
            const next = event.target.value;
            if (!isMediaType(next)) return;
            if (!name.trim() || name.trim() === DEFAULT_NAMES[type]) setName(DEFAULT_NAMES[next]);
            setType(next);
          }}
        >
          {Object.entries(DEFAULT_NAMES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="block font-medium">
        Display name
        <input
          className={fieldClass}
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <LibraryFolders picked={picked} onChange={setPicked} />
      <section className="space-y-4 border-t border-border pt-5">
        <h3 className="text-lg font-semibold">Library settings</h3>
        <Choice
          label="Metadata language"
          value={language}
          options={LANGUAGE_OPTIONS}
          onChange={setLanguage}
        />
        <Choice
          label="Certification country"
          value={settings.certificationCountry}
          options={[["", "Inherit"], ...countryOptions]}
          onChange={(certificationCountry) => setSettings({ ...settings, certificationCountry })}
        />
        <Choice
          label="Image language"
          value={settings.imageLanguage}
          options={[["", "Inherit"], ...LANGUAGE_OPTIONS]}
          onChange={(imageLanguage) => setSettings({ ...settings, imageLanguage })}
        />
        {toggle("excludeFromSearch", "Exclude from search")}
        {toggle("mergeFolders", "Merge top-level folders in folder view")}
      </section>
      <section className="space-y-4 border-t border-border pt-5">
        <h3 className="text-lg font-semibold">Scanning</h3>
        <Choice
          label="Scan mode"
          value={settings.scanMode}
          options={[
            ["default", "Default"],
            ["files", "Prefer file names"],
            ["folders", "Prefer folder names"],
          ]}
          onChange={(scanMode) => {
            if (scanMode === "default" || scanMode === "files" || scanMode === "folders") {
              setSettings({ ...settings, scanMode });
            }
          }}
        />
      </section>
      <section className="space-y-4 border-t border-border pt-5">
        <h3 className="text-lg font-semibold">Ignore files</h3>
        <label className="block font-medium">
          Ignore sample files smaller than (MB)
          <input
            type="number"
            min="0"
            max="4294967295"
            step="1"
            className={fieldClass}
            defaultValue={settings.sampleMb}
            onChange={(event) => setSettings({ ...settings, sampleMb: Number(event.target.value) })}
          />
        </label>
        {toggle("plexIgnore", "Read .plexignore alongside .embyignore")}
      </section>
      <section className="space-y-4 border-t border-border pt-5">
        <h3 className="text-lg font-semibold">Automatic grouping</h3>
        {toggle("multiPart", "Group multi-part videos into one title")}
      </section>
      <div className="sticky bottom-0 z-10 space-y-2 bg-[var(--overlay)] py-3">
        {submit.isError && (
          <p role="alert" className="text-danger-soft-foreground">
            {submit.error.message}
          </p>
        )}
        <Button
          type="submit"
          variant="primary"
          isDisabled={!canSubmit}
          className="h-11 w-full rounded-full font-semibold"
        >
          {submit.isPending
            ? initialLibrary
              ? "Saving…"
              : "Creating and scanning…"
            : completeLabel}
        </Button>
      </div>
    </form>
  );
}
