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
import {
  defaultOrder,
  labNames,
  sections,
  updateLabs,
  useLabs,
  type Section,
} from '@/labs'
import { metrics } from '@/layout-metrics'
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
            <SettingsRow title={labNames.lightMode}>
              <Toggle
                value={enabled.lightMode === true}
                onValueChange={(value) =>
                  updateLabs({ enabled: { ...enabled, lightMode: value } })
                }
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
