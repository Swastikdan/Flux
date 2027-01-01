import { desktop, useDesktopInteraction } from '@/desktop'
import { Platform } from 'nitro-ui-core'
import {
  GestureRecognizerState,
  PanGestureRecognizer,
  View,
  type Animator,
  type ViewRef,
} from 'nitro-ui-renderer'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import eyeIcon from '@/assets/icons/eye.svg'
import plusIcon from '@/assets/icons/plus.svg'
import { Icon } from '@/components/Icon'
import { Pressable } from '@/components/Pressable'
import { MotionAllowed } from '@/components/Shimmer'
import {
  SettingsGroup,
  SettingsRow,
  SettingsScroll,
  SettingsSection,
  SettingsSectionLabel,
} from '@/components/Settings'
import { Text } from '@/components/Text'
import { Toggle } from '@/components/Toggle'
import { triggerHaptic } from '@/haptics'
import { defaultOrder, labNames, type Section, sections, setLab, updateLabs, useLabs } from '@/labs'
import { metrics } from '@/layout-metrics'
import { serializeLibraryBackup } from '@/library-backup'
import { nativeLibrary } from '@/local-library'
import { useApp } from '@/state'
import { useColors } from '@/theme'

const ROW_HEIGHT = desktop ? 44 : 64
const ROW_STRIDE = ROW_HEIGHT + (desktop ? 1 : metrics.groupGap)

export function LabsSettings() {
  const { enabled } = useLabs()
  if (desktop)
    return (
      <SettingsScroll>
          <SettingsSection title="Videos on this Mac">
            <SettingsGroup>
              <DeviceLabs part="videos" />
            </SettingsGroup>
          </SettingsSection>
          <SettingsSection title="Library backup">
            <SettingsGroup>
              <DeviceLabs part="backup" />
            </SettingsGroup>
          </SettingsSection>
      </SettingsScroll>
    )
  return (
    <SettingsScroll>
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
    </SettingsScroll>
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

function DeviceLabs({ part }: { part?: 'videos' | 'backup' }) {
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
      if (grant === 'denied') return desktop
          ? 'Allow Flux to read Movies or Downloads in System Settings to continue.'
          : 'Allow video access in Android settings to continue.'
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
      {part === 'backup' ? null : (
        <>
      {(['discovery', 'clips'] as const).map((key) => (
        <SettingsRow
          key={key}
          title={labNames[key]}
          subtitle={
            key === 'discovery'
              ? desktop
                ? 'Add movies and shows from your Movies and Downloads folders.'
                : 'Group videos by file and folder names. Online matching follows your metadata setting.'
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
        </>
      )}
      {part === 'videos' ? null : (
        <>
      <SettingsRow
        title={labNames.backup}
        subtitle={
          desktop
            ? 'Save locations and metadata to a file. Videos are excluded.'
            : 'Save locations and metadata to a file on your phone. Videos are excluded.'
        }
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
        </>
      )}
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
  eye = false,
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
  /** Shows a hide button instead of a switch. */
  eye?: boolean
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
        cornerRadius: desktop ? 0 : metrics.rowRadius,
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
        <Text weight="medium" fontSize={desktop ? 13 : 15} color={colors.ink}>
          {sections[sectionKey]}
        </Text>
      </View>
      {eye ? (
        <SectionButton icon={eyeIcon} tooltip="Hide" onPress={() => onToggle(false)} />
      ) : (
        <Toggle value={!hidden} onValueChange={onToggle} />
      )}
    </View>
  )
}

/** Drag-to-reorder for a stack of section rows. Returns the props each row needs. */
function useSectionDrag(order: Section[], onReorder: (next: Section[]) => void) {
  const motionAllowed = useContext(MotionAllowed)
  const motionAllowedRef = useRef(motionAllowed)
  motionAllowedRef.current = motionAllowed
  const [draggingKey, setDraggingKey] = useState<Section | null>(null)
  const orderRef = useRef(order)
  orderRef.current = order
  const rowRefs = useRef<Partial<Record<Section, ViewRef | null>>>({})
  const rowAnims = useRef<Partial<Record<Section, Animator | null>>>({})
  const rowShifts = useRef<Partial<Record<Section, number>>>({})
  const dragRef = useRef<{ key: Section; fromIndex: number; targetIndex: number } | null>(null)

  const registerRef = (key: Section, node: ViewRef | null) => {
    rowRefs.current[key] = node
  }

  const stopAnim = (key: Section) => {
    rowAnims.current[key]?.stopAnimation(true)
    rowAnims.current[key] = null
  }

  const moveRow = (key: Section, shift: number, animate: boolean) => {
    const node = rowRefs.current[key]
    if (!node) return
    stopAnim(key)
    rowShifts.current[key] = shift
    if (!animate || !motionAllowedRef.current) {
      node.setTranslation(0, shift, 0)
      return
    }
    const anim = node.animateSpring(0.22, 0.86, () => {
      node.setTranslation(0, shift, 0)
    })
    rowAnims.current[key] = anim
    anim.startAnimation()
  }

  const resetTranslations = (animate: boolean) => {
    for (const key of orderRef.current) {
      moveRow(key, 0, animate)
    }
  }

  useEffect(
    () => () => {
      for (const anim of Object.values(rowAnims.current)) {
        anim?.stopAnimation(true)
      }
      rowAnims.current = {}
    },
    [],
  )

  const onDragStart = (fromIndex: number, key: Section) => {
    for (const itemKey of orderRef.current) {
      stopAnim(itemKey)
      rowShifts.current[itemKey] = 0
    }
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
    const rubber = (excess: number) => (excess * 28) / (excess + 28)
    const offset =
      dy > maxOffset
        ? maxOffset + rubber(dy - maxOffset)
        : dy < minOffset
          ? minOffset - rubber(minOffset - dy)
          : dy
    stopAnim(drag.key)
    rowRefs.current[drag.key]?.setTranslation(0, offset, 0)
    const clamped = Math.max(minOffset, Math.min(maxOffset, dy))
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
      if ((rowShifts.current[itemKey] ?? 0) !== shift) {
        moveRow(itemKey, shift, true)
      }
    }
  }

  const onDragEnd = (commit: boolean) => {
    const drag = dragRef.current
    dragRef.current = null
    setDraggingKey(null)
    const reordered = commit && drag !== null && drag.fromIndex !== drag.targetIndex
    if (!reordered) {
      resetTranslations(true)
      return
    }
    resetTranslations(false)
    const next = [...orderRef.current]
    const [moved] = next.splice(drag.fromIndex, 1)
    if (moved === undefined) return
    next.splice(drag.targetIndex, 0, moved)
    onReorder(next)
  }

  return { draggingKey, rowProps: { registerRef, onDragStart, onDragMove, onDragEnd } }
}

function setSectionShown(key: Section, show: boolean, hidden: Section[]) {
  updateLabs({ hidden: show ? hidden.filter((entry) => entry !== key) : [...hidden, key] })
}

function SectionButton({
  icon,
  tooltip,
  onPress,
}: {
  icon: typeof eyeIcon
  tooltip: string
  onPress: () => void
}) {
  const colors = useColors()
  const ref = useRef<ViewRef>(null)
  const empty = useRef<ViewRef>(null)
  const [hovered, setHovered] = useState(false)
  useDesktopInteraction(desktop ? ref : empty, { tooltip, onHoverChange: setHovered })
  return (
    <View ref={ref}>
      <Pressable
        onPress={onPress}
        haptic="selection"
        pressScale={0.92}
        layout={{
          width: desktop ? 30 : 48,
          height: desktop ? 30 : 48,
          alignItems: 'center',
          justifyContent: 'center',
        }}
        style={{ background: hovered ? colors.tonal : 'transparent', cornerRadius: 8 }}
      >
        <Icon source={icon} size={desktop ? 16 : 20} color={hovered ? colors.ink : colors.muted} />
      </Pressable>
    </View>
  )
}

/** Home layout editor for wide settings: shown sections in order, hidden ones below. */
export function HomeSections() {
  const { order: saved, hidden } = useLabs()
  // Desktop opens links from the top bar, so that section has no place on Home there.
  const order = desktop ? saved.filter((key) => key !== 'playUrl') : saved
  const shown = order.filter((key) => !hidden.includes(key))
  const off = order.filter((key) => hidden.includes(key))
  const { draggingKey, rowProps } = useSectionDrag(shown, (next) =>
    updateLabs({ order: [...next, ...saved.filter((key) => !next.includes(key))] }),
  )
  const changed = hidden.length > 0 || saved.some((key, index) => key !== defaultOrder[index])
  const colors = useColors()
  return (
    <SettingsSection
      title="Home screen"
      action={
        <Pressable
          onPress={() => updateLabs({ order: defaultOrder, hidden: [] })}
          disabled={!changed}
          layout={{ height: 26, paddingHorizontal: 8, justifyContent: 'center' }}
          style={{ opacity: changed ? 1 : 0.4 }}
        >
          <Text weight="medium" fontSize={12.5} color={colors.ink}>
            Reset
          </Text>
        </Pressable>
      }
    >
      <SettingsGroup>
        {shown.map((key, index) => (
          <DraggableSectionRow
            key={key}
            sectionKey={key}
            index={index}
            dragging={draggingKey === key}
            hidden={false}
            eye
            onToggle={() => setSectionShown(key, false, hidden)}
            {...rowProps}
          />
        ))}
      </SettingsGroup>
      {off.length ? (
        <>
          <SettingsSectionLabel>Hidden</SettingsSectionLabel>
          <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {off.map((key) => (
              <Pressable
                key={key}
                onPress={() => setSectionShown(key, true, hidden)}
                haptic="selection"
                layout={{
                  minHeight: desktop ? 32 : 44,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 7,
                  paddingLeft: 10,
                  paddingRight: 13,
                }}
                style={{ background: colors.surface, cornerRadius: 999 }}
              >
                <Icon source={plusIcon} size={14} color={colors.muted} />
                <Text weight="medium" fontSize={13} color={colors.muted}>
                  {sections[key]}
                </Text>
              </Pressable>
            ))}
          </View>
        </>
      ) : null}
    </SettingsSection>
  )
}

export function HomeLayoutSettings() {
  const { order, hidden } = useLabs()
  const { draggingKey, rowProps } = useSectionDrag(order, (next) => updateLabs({ order: next }))

  return (
    <SettingsScroll>
      <SettingsSectionLabel>Home sections</SettingsSectionLabel>
      <SettingsGroup>
        {order.map((key, index) => (
          <DraggableSectionRow
            key={key}
            sectionKey={key}
            index={index}
            dragging={draggingKey === key}
            hidden={hidden.includes(key)}
            onToggle={(show) => setSectionShown(key, show, hidden)}
            {...rowProps}
          />
        ))}
        <SettingsRow
          title="Reset home sections"
          onPress={() => updateLabs({ order: defaultOrder, hidden: [] })}
          last
        />
      </SettingsGroup>
    </SettingsScroll>
  )
}
