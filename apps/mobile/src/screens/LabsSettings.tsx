import { Platform } from 'nitro-ui-core'
import {
  GestureRecognizerState,
  PanGestureRecognizer,
  ScrollView,
  ScrollViewContent,
  useSafeAreaInsets,
  View,
  type ViewRef,
} from 'nitro-ui-renderer'
import { useEffect, useMemo, useRef, useState } from 'react'
import { SettingsGroup, SettingsRow, SettingsSectionLabel } from '@/components/Settings'
import { Text } from '@/components/Text'
import { Toggle } from '@/components/Toggle'
import { triggerHaptic } from '@/haptics'
import { defaultOrder, labNames, type Section, sections, setLab, updateLabs, useLabs } from '@/labs'
import { metrics } from '@/layout-metrics'
import { serializeLibraryBackup } from '@/library-backup'
import { nativeLibrary } from '@/local-library'
import { useApp } from '@/state'
import { useColors } from '@/theme'

const ROW_HEIGHT = 64
const ROW_STRIDE = ROW_HEIGHT + metrics.groupGap

export function LabsSettings() {
  const { enabled } = useLabs()
  const insets = useSafeAreaInsets()
  return (
    <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never">
      <ScrollViewContent
        layout={{
          paddingHorizontal: metrics.gutter,
          paddingBottom: insets.bottom + 28,
          gap: metrics.sectionGap,
        }}
      >
        {Platform.OS === 'android' ? (
          <SettingsGroup>
            <DeviceLabs />
            {typeof nativeLibrary().tvShare === 'function' ? <TvSharing /> : null}
            <SettingsRow title={labNames.lightMode}>
              <Toggle
                value={enabled.lightMode === true}
                onValueChange={(value) => updateLabs({ enabled: { ...enabled, lightMode: value } })}
              />
            </SettingsRow>
            <SettingsRow
              title={labNames.downloads}
              subtitle="Save the next episode over Wi-Fi and remove watched automatic downloads."
              last
            >
              <Toggle
                value={enabled.downloads === true}
                onValueChange={(value) =>
                  updateLabs({ enabled: { ...enabled, downloads: value } })
                }
              />
            </SettingsRow>
          </SettingsGroup>
        ) : null}
      </ScrollViewContent>
    </ScrollView>
  )
}

function TvSharing() {
  const { device } = useApp()
  const [state, setState] = useState({ enabled: false, count: 0, paired: 0, error: '', code: '' })
  const generation = useRef(0)
  async function command(action: string, data = '') {
    const id = ++generation.current
    try {
      const result = await nativeLibrary().tvShare(action, data)
      if (id === generation.current) setState(JSON.parse(result))
    } catch (error) {
      if (id === generation.current)
        setState((old) => ({ ...old, error: error instanceof Error ? error.message : 'Sharing unavailable.' }))
    }
  }
  useEffect(() => {
    void command('status')
    const timer = setInterval(() => void command('status'), 2000)
    return () => {
      generation.current++
      clearInterval(timer)
    }
  }, [])
  return (
    <>
      <SettingsRow
        title="Share with TV"
        subtitle={state.error || (state.enabled
          ? `Sharing ${state.count} videos. Open Nearby phones on your TV. Keep this page open to pair.`
          : 'Share your movie and show folders with approved TVs on Wi-Fi. Stops when Wi-Fi disconnects.')}
      >
        <Toggle
          value={state.enabled}
          onValueChange={(value) => {
            if (!value) return void command('stop')
            const files = device.catalog.flatMap((root) =>
              root.files.map(({ uri, name }) => ({ uri, name })),
            )
            void command('start', JSON.stringify(files))
          }}
        />
      </SettingsRow>
      {state.code ? (
        <SettingsRow
          title={`Approve TV · ${state.code}`}
          subtitle="Tap only if the same code appears on your TV."
          onPress={() => void command('approve', state.code)}
        />
      ) : null}
      {state.paired > 0 ? (
        <SettingsRow
          title={`Forget paired TVs (${state.paired})`}
          subtitle="Stop sharing and require approval again."
          onPress={() => void command('forget')}
        />
      ) : null}
    </>
  )
}

function DeviceLabs() {
  const { enabled } = useLabs()
  const { device, libraryRoots, matches, addLibraryFolder, importBackup, preferences } = useApp()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  async function run(task: () => Promise<string>) {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      setMessage(await task())
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not complete this action.')
    } finally {
      setBusy(false)
    }
  }
  function access(key?: 'discovery' | 'clips') {
    void run(async () => {
      const grant = await nativeLibrary().requestVideoAccess()
      if (grant === 'denied') return 'Allow video access in Android settings to continue.'
      if (key) setLab(key, true)
      if (enabled.discovery || enabled.clips) await device.refresh()
      return ''
    })
  }
  const pending = device.backup?.folders.filter(
    (folder) => !libraryRoots.some((root) => root.uri === folder.uri),
  )
  return (
    <>
      {(['discovery', 'clips'] as const).map((key) => (
        <SettingsRow
          key={key}
          title={labNames[key]}
          subtitle={
            key === 'discovery'
              ? 'Group videos by file and folder names. Online matching follows your metadata setting.'
              : 'Show other videos, including personal clips, on Home.'
          }
        >
          <Toggle
            value={enabled[key] === true}
            onValueChange={(value) => (value ? access(key) : setLab(key, false))}
          />
        </SettingsRow>
      ))}
      {device.status ? (
        <SettingsRow title="Video access" subtitle={device.status} onPress={() => access()} />
      ) : null}
      {(enabled.discovery || enabled.clips) && preferences.source === 'server' ? (
        <SettingsRow
          title="Device library paused"
          subtitle="Select a source that includes this device."
        />
      ) : null}
      <SettingsRow
        title={labNames.backup}
        subtitle="Save locations and metadata to a file on your phone. Videos are excluded."
      >
        <Toggle
          value={enabled.backup === true}
          onValueChange={(value) => {
            setLab('backup', value)
            setMessage('')
          }}
        />
      </SettingsRow>
      {enabled.backup ? (
        <>
          <SettingsRow
            title="Save backup"
            subtitle="Choose a private location. The file is unencrypted."
            onPress={() =>
              void run(async () => {
                if (!device.catalog.length)
                  return 'Add a folder or discover movies and shows first.'
                const result = await nativeLibrary().libraryBackup(
                  'save',
                  serializeLibraryBackup(device.catalog, matches),
                )
                return result ? 'Backup saved.' : ''
              })
            }
          />
          <SettingsRow
            title="Restore backup"
            subtitle="Only matching files will receive saved metadata."
            onPress={() =>
              void run(async () => {
                const raw = await nativeLibrary().libraryBackup('restore', '')
                if (!raw) return ''
                await importBackup(raw)
                return 'Backup loaded. Existing matches are kept.'
              })
            }
          />
          {device.backup?.device && !enabled.discovery ? (
            <SettingsRow
              title="Restore device titles"
              subtitle="Turn on Find movies and shows to validate saved locations."
              onPress={() => access('discovery')}
            />
          ) : null}
          {pending?.map((folder) => (
            <SettingsRow
              key={folder.uri}
              title={'Reconnect ' + folder.name}
              subtitle="Choose the original folder to validate files."
              onPress={() =>
                void run(async () => {
                  const ok = await addLibraryFolder(folder.kind, undefined, folder.uri)
                  return ok ? 'Folder validated.' : ''
                })
              }
            />
          ))}
        </>
      ) : null}
      {busy || message ? <SettingsRow title={busy ? 'Working…' : message} /> : null}
    </>
  )
}

function DragHandle() {
  const colors = useColors()
  return (
    <View layout={{ gap: 4, alignItems: 'center', justifyContent: 'center' }}>
      {[0, 1, 2].map((bar) => (
        <View
          key={bar}
          layout={{ width: 16, height: 2 }}
          style={{ background: colors.muted, cornerRadius: 1 }}
        />
      ))}
    </View>
  )
}

function DraggableSectionRow({
  sectionKey,
  index,
  dragging,
  hidden,
  onToggle,
  registerRef,
  onDragStart,
  onDragMove,
  onDragEnd,
}: {
  sectionKey: Section
  index: number
  dragging: boolean
  hidden: boolean
  onToggle: (show: boolean) => void
  registerRef: (key: Section, node: ViewRef | null) => void
  onDragStart: (fromIndex: number, key: Section) => void
  onDragMove: (dy: number) => void
  onDragEnd: (commit: boolean) => void
}) {
  const colors = useColors()
  const indexRef = useRef(index)
  indexRef.current = index
  const keyRef = useRef(sectionKey)
  keyRef.current = sectionKey
  const callbacksRef = useRef({ onDragStart, onDragMove, onDragEnd })
  callbacksRef.current = { onDragStart, onDragMove, onDragEnd }

  const dragGesture = useMemo(() => {
    const pan = new PanGestureRecognizer()
    pan.gestureRecognizerShouldBegin = (recognizer, view) => {
      const { x, y } = recognizer.translation(view)
      return Math.abs(y) >= Math.abs(x) * 0.8
    }
    pan.onPan = (recognizer, view) => {
      const state = recognizer.state
      if (state === GestureRecognizerState.Began) {
        callbacksRef.current.onDragStart(indexRef.current, keyRef.current)
        return
      }
      if (state === GestureRecognizerState.Changed) {
        callbacksRef.current.onDragMove(recognizer.translation(view).y)
        return
      }
      callbacksRef.current.onDragEnd(state === GestureRecognizerState.Ended)
    }
    return pan
  }, [])

  useEffect(() => () => dragGesture.dispose(), [dragGesture])

  return (
    <View
      ref={(node: ViewRef | null) => registerRef(sectionKey, node)}
      layout={{
        height: ROW_HEIGHT,
        flexDirection: 'row',
        alignItems: 'center',
        paddingRight: metrics.rowInset,
        gap: 6,
      }}
      style={{
        background: dragging ? colors.elevated : colors.surface,
        cornerRadius: metrics.rowRadius,
        opacity: dragging ? 0.96 : 1,
      }}
    >
      <View
        gestureRecognizers={[dragGesture]}
        layout={{
          width: 48,
          height: ROW_HEIGHT,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <DragHandle />
      </View>
      <View layout={{ flex: 1 }}>
        <Text weight="medium" fontSize={15} color={colors.ink}>
          {sections[sectionKey]}
        </Text>
      </View>
      <Toggle value={!hidden} onValueChange={onToggle} />
    </View>
  )
}

export function HomeLayoutSettings() {
  const { order, hidden } = useLabs()
  const insets = useSafeAreaInsets()
  const [draggingKey, setDraggingKey] = useState<Section | null>(null)
  const orderRef = useRef(order)
  orderRef.current = order
  const rowRefs = useRef<Partial<Record<Section, ViewRef | null>>>({})
  const dragRef = useRef<{ key: Section; fromIndex: number; targetIndex: number } | null>(null)

  const registerRef = (key: Section, node: ViewRef | null) => {
    rowRefs.current[key] = node
  }

  const resetTranslations = () => {
    for (const key of orderRef.current) {
      rowRefs.current[key]?.setTranslation(0, 0, 0)
    }
  }

  const onDragStart = (fromIndex: number, key: Section) => {
    dragRef.current = { key, fromIndex, targetIndex: fromIndex }
    setDraggingKey(key)
    triggerHaptic('light')
  }

  const onDragMove = (dy: number) => {
    const drag = dragRef.current
    if (!drag) return
    const items = orderRef.current
    const maxOffset = (items.length - 1 - drag.fromIndex) * ROW_STRIDE
    const minOffset = -drag.fromIndex * ROW_STRIDE
    const clamped = Math.max(minOffset, Math.min(maxOffset, dy))
    rowRefs.current[drag.key]?.setTranslation(0, clamped, 0)
    const rawTarget = Math.round(drag.fromIndex + clamped / ROW_STRIDE)
    const targetIndex = Math.max(0, Math.min(items.length - 1, rawTarget))
    if (targetIndex !== drag.targetIndex) {
      drag.targetIndex = targetIndex
      triggerHaptic('selection')
    }
    for (let i = 0; i < items.length; i += 1) {
      const itemKey = items[i]!
      if (itemKey === drag.key) continue
      let shift = 0
      if (drag.fromIndex < targetIndex && i > drag.fromIndex && i <= targetIndex) {
        shift = -ROW_STRIDE
      } else if (drag.fromIndex > targetIndex && i >= targetIndex && i < drag.fromIndex) {
        shift = ROW_STRIDE
      }
      rowRefs.current[itemKey]?.setTranslation(0, shift, 0)
    }
  }

  const onDragEnd = (commit: boolean) => {
    const drag = dragRef.current
    dragRef.current = null
    resetTranslations()
    setDraggingKey(null)
    if (!commit || !drag || drag.fromIndex === drag.targetIndex) return
    const next = [...orderRef.current]
    const [moved] = next.splice(drag.fromIndex, 1)
    if (moved === undefined) return
    next.splice(drag.targetIndex, 0, moved)
    updateLabs({ order: next })
  }

  return (
    <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never">
      <ScrollViewContent
        layout={{
          paddingHorizontal: metrics.gutter,
          paddingBottom: insets.bottom + 28,
          gap: metrics.sectionGap,
        }}
      >
        <SettingsSectionLabel>Home sections</SettingsSectionLabel>
        <SettingsGroup>
          {order.map((key, index) => (
            <DraggableSectionRow
              key={key}
              sectionKey={key}
              index={index}
              dragging={draggingKey === key}
              hidden={hidden.includes(key)}
              onToggle={(show) =>
                updateLabs({
                  hidden: show ? hidden.filter((k) => k !== key) : [...hidden, key],
                })
              }
              registerRef={registerRef}
              onDragStart={onDragStart}
              onDragMove={onDragMove}
              onDragEnd={onDragEnd}
            />
          ))}
          <SettingsRow
            title="Reset home sections"
            onPress={() => updateLabs({ order: defaultOrder, hidden: [] })}
            last
          />
        </SettingsGroup>
      </ScrollViewContent>
    </ScrollView>
  )
}
