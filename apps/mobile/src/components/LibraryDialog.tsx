import { TextInput, View } from 'nitro-ui-renderer'
import { useState } from 'react'
import plusIcon from '@/assets/icons/plus.svg'
import { BottomSheet, SheetRow } from '@/components/BottomSheet'
import { ActionBar, Button } from '@/components/Buttons'
import { DesktopDialog } from '@/components/DesktopSheet'
import { Notice } from '@/components/Notice'
import { SettingsGroup, SettingsRow, SettingsSection } from '@/components/Settings'
import { Toggle } from '@/components/Toggle'
import { fieldHeight } from '@/desktop'
import {
  type LibraryFolderKind,
  type LibraryRoot,
  type LocalLibrarySettings,
  nativeLibrary,
} from '@/local-library'
import { useApp } from '@/state'
import { useColors } from '@/theme'

export const metadataLanguages: [string, string][] = [
  ['en-US', 'English (US)'],
  ['en-GB', 'English (UK)'],
  ['hi-IN', 'Hindi (India)'],
  ['ja-JP', 'Japanese'],
  ['ko-KR', 'Korean'],
  ['fr-FR', 'French'],
  ['es-ES', 'Spanish'],
]

export const metadataRegions: [string, string][] = [
  ['US', 'United States'],
  ['IN', 'India'],
  ['GB', 'United Kingdom'],
  ['CA', 'Canada'],
  ['AU', 'Australia'],
  ['JP', 'Japan'],
]

const languages: [string, string][] = [['', 'Default'], ...metadataLanguages]
const countries: [string, string][] = [['', 'Default'], ...metadataRegions]
const kinds: [LibraryFolderKind, string][] = [
  ['movies', 'Movies'],
  ['tv', 'TV shows'],
]
const scanModes: [LocalLibrarySettings['scanMode'], string][] = [
  ['default', 'Default'],
  ['files', 'Prefer file names'],
  ['folders', 'Prefer folder names'],
]

export function libraryFolderPath(uri: string) {
  try {
    return decodeURIComponent(uri.replace(/^file:\/\//, ''))
  } catch {
    return uri
  }
}

function Choice<T extends string>({
  title,
  options,
  value,
  onChange,
}: {
  title: string
  options: [T, string][]
  value: T
  onChange: (value: T) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <SettingsRow
        title={title}
        menu
        value={options.find(([key]) => key === value)?.[1] ?? value}
        onPress={() => setOpen(true)}
      />
      <BottomSheet menu open={open} title={title} onClose={() => setOpen(false)}>
        {options.map(([key, label]) => (
          <SheetRow
            key={key}
            label={label}
            role="radio"
            active={key === value}
            onPress={() => {
              setOpen(false)
              onChange(key)
            }}
          />
        ))}
      </BottomSheet>
    </>
  )
}

export function LibraryDialog({
  editing,
  onClose,
}: {
  editing?: LibraryRoot
  onClose: () => void
}) {
  const colors = useColors()
  const { libraryRoots, saveLibrary } = useApp()
  const [kind, setKind] = useState<LibraryFolderKind>(editing?.kind ?? 'movies')
  const [name, setName] = useState(editing?.name ?? 'Movies')
  const [uris, setUris] = useState<string[]>(() => {
    if (!editing) return []
    if (!editing.libraryId) return [editing.uri]
    return libraryRoots
      .filter((root) => root.libraryId === editing.libraryId)
      .map((root) => root.uri)
  })
  const [settings, setSettings] = useState<LocalLibrarySettings>({
    language: '',
    certificationCountry: '',
    imageLanguage: '',
    excludeFromSearch: false,
    mergeFolders: false,
    scanMode: 'default',
    sampleMb: 0,
    plexIgnore: false,
    multiPart: false,
    ...editing?.settings,
  })
  const [sample, setSample] = useState(String(settings.sampleMb))
  const [saving, setSaving] = useState(false)
  const [folderError, setFolderError] = useState('')
  const [error, setError] = useState('')
  const sampleMb = Number(sample)
  const validSize = Number.isInteger(sampleMb) && sampleMb >= 0 && sampleMb <= 4294967295
  const fieldStyle = { background: colors.tonal, cornerRadius: 14 }

  function update(change: Partial<LocalLibrarySettings>) {
    setSettings((current) => ({ ...current, ...change }))
  }

  async function addFolder() {
    setFolderError('')
    try {
      const uri = await nativeLibrary().pickFolder()
      if (!uri) return
      if (uris.includes(uri)) {
        setFolderError('This folder is already in the library.')
        return
      }
      setUris((current) => [...current, uri])
    } catch (cause) {
      setFolderError(cause instanceof Error ? cause.message : 'Could not open the folder picker.')
    }
  }

  async function save() {
    setSaving(true)
    setError('')
    try {
      await saveLibrary(uris, name.trim(), kind, { ...settings, sampleMb }, editing)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the library.')
      setSaving(false)
    }
  }

  return (
    <DesktopDialog
      open
      wide
      footer={
        <View layout={{ paddingHorizontal: 8, paddingBottom: 8 }}>
          <ActionBar>
            <Button
              label={saving ? 'Saving…' : 'Save'}
              disabled={saving || !name.trim() || !uris.length || !validSize}
              onPress={save}
            />
            <Button label="Cancel" variant="tonal" disabled={saving} onPress={onClose} />
          </ActionBar>
        </View>
      }
      title={editing ? 'Edit library' : 'New library'}
      onClose={() => {
        if (!saving) onClose()
      }}
    >
      <View layout={{ gap: 14, padding: 8 }} isUserInteractionEnabled={!saving}>
        <SettingsGroup>
          <Choice
            title="Content type"
            value={kind}
            options={kinds}
            onChange={(next) => {
              if (name === (kind === 'tv' ? 'TV shows' : 'Movies'))
                setName(next === 'tv' ? 'TV shows' : 'Movies')
              setKind(next)
            }}
          />
          <SettingsRow title="Display name">
            <TextInput
              key={kind}
              defaultValue={name}
              placeholder={kind === 'tv' ? 'TV shows' : 'Movies'}
              onTextChanged={({ text }) => setName(text)}
              layout={{ width: '56%', height: fieldHeight, paddingHorizontal: 10 }}
              style={fieldStyle}
            />
          </SettingsRow>
        </SettingsGroup>
        <SettingsSection
          title="Folders"
          action={
            <Button
              label="Add"
              icon={plusIcon}
              size="compact"
              variant="tonal"
              onPress={addFolder}
            />
          }
        >
          {uris.length ? (
            <SettingsGroup>
              {uris.map((uri) => (
                <SettingsRow key={uri} title={libraryFolderPath(uri)}>
                  <Button
                    label="Remove"
                    size="compact"
                    variant="ghost"
                    onPress={() => {
                      setFolderError('')
                      setUris(uris.filter((entry) => entry !== uri))
                    }}
                  />
                </SettingsRow>
              ))}
            </SettingsGroup>
          ) : null}
          {folderError ? <Notice message={folderError} tone="danger" /> : null}
        </SettingsSection>
        <SettingsSection title="Library settings">
          <SettingsGroup>
            <Choice
              title="Metadata language"
              options={languages}
              value={settings.language}
              onChange={(language) => update({ language })}
            />
            <Choice
              title="Certification country"
              options={countries}
              value={settings.certificationCountry}
              onChange={(certificationCountry) => update({ certificationCountry })}
            />
            <Choice
              title="Image language"
              options={languages}
              value={settings.imageLanguage}
              onChange={(imageLanguage) => update({ imageLanguage })}
            />
            <SettingsRow title="Exclude from global search">
              <Toggle
                value={settings.excludeFromSearch}
                onValueChange={(excludeFromSearch) => update({ excludeFromSearch })}
              />
            </SettingsRow>
            <SettingsRow title="Merge top-level folders in folder view">
              <Toggle
                value={settings.mergeFolders}
                onValueChange={(mergeFolders) => update({ mergeFolders })}
              />
            </SettingsRow>
            <Choice
              title="Scanning mode"
              options={scanModes}
              value={settings.scanMode}
              onChange={(scanMode) => update({ scanMode })}
            />
          </SettingsGroup>
        </SettingsSection>
        <SettingsSection title="Ignore files">
          <SettingsGroup>
            <SettingsRow title="Ignore samples smaller than (MB)">
              <TextInput
                defaultValue={String(settings.sampleMb)}
                placeholder="0"
                onTextChanged={({ text }) => setSample(text)}
                layout={{ width: 88, height: fieldHeight, paddingHorizontal: 10 }}
                style={fieldStyle}
              />
            </SettingsRow>
            <SettingsRow title="Also read .plexignore files">
              <Toggle
                value={settings.plexIgnore}
                onValueChange={(plexIgnore) => update({ plexIgnore })}
              />
            </SettingsRow>
          </SettingsGroup>
          {validSize ? null : (
            <Notice message="Enter a whole number of MB, or 0 to keep samples." tone="danger" />
          )}
        </SettingsSection>
        <SettingsSection title="Automatic grouping">
          <SettingsGroup>
            <SettingsRow title="Group multi-part videos">
              <Toggle
                value={settings.multiPart}
                onValueChange={(multiPart) => update({ multiPart })}
              />
            </SettingsRow>
          </SettingsGroup>
        </SettingsSection>
        {error ? <Notice message={error} tone="danger" /> : null}
      </View>
    </DesktopDialog>
  )
}
