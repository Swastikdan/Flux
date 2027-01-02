import {
  AnimationCurve,
  ScrollView,
  ScrollViewContent,
  View,
  type ViewRef,
} from 'nitro-ui-renderer'
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import chevronLeft from '@/assets/icons/chevron-left.svg'
import chevronRight from '@/assets/icons/chevron-right.svg'
import clockIcon from '@/assets/icons/clock.svg'
import folderIcon from '@/assets/icons/folder.svg'
import fullscreenIcon from '@/assets/icons/fullscreen.svg'
import headphonesIcon from '@/assets/icons/headphones.svg'
import searchIcon from '@/assets/icons/search.svg'
import settingsIcon from '@/assets/icons/settings.svg'
import slidersIcon from '@/assets/icons/sliders.svg'
import speedIcon from '@/assets/icons/speed.svg'
import subtitlesIcon from '@/assets/icons/subtitles.svg'
import { Chip } from '@/components/Buttons'
import { FloatingMenuItem } from '@/components/FloatingMenu'
import { Icon } from '@/components/Icon'
import type { TrackOption } from '@/components/PlayerOverlays'
import { Pressable } from '@/components/Pressable'
import { FluxSpinner } from '@/components/PullToRefresh'
import { MotionAllowed } from '@/components/Shimmer'
import { Text } from '@/components/Text'
import { ESCAPE, tv, useDesktopInteraction } from '@/desktop'
import { metrics } from '@/layout-metrics'
import { SUBTITLE_STYLES, type SubtitleStylePreset } from '@/player-tracks'
import {
  searchSubtitles,
  subtitleLanguageCode,
  type SubtitleGroup,
  type SubtitleTarget,
} from '@/subtitle-search'
import { useColors } from '@/theme'

export type PlayerMenuPage =
  | 'settings'
  | 'subtitles'
  | 'second'
  | 'captions'
  | 'search'
  | 'audio'
  | 'speed'
  | 'fit'
  | 'sleep'
  | 'quality'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }
const HEADER = 44
const MORPH_MS = 190
// One width for every page, so opening one only changes the height.
const WIDTH = 340
// Leaves half a row showing, so a long list looks scrollable.
const MAX_HEIGHT = 438
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]
const SIZES = [80, 100, 125, 150, 200]

const pages: Record<PlayerMenuPage, { title: string; back?: PlayerMenuPage }> = {
  settings: { title: 'Settings' },
  subtitles: { title: 'Subtitles', back: 'settings' },
  second: { title: 'Second subtitles', back: 'subtitles' },
  captions: { title: 'Subtitle settings', back: 'subtitles' },
  search: { title: 'Search subtitles', back: 'subtitles' },
  audio: { title: 'Audio', back: 'settings' },
  speed: { title: 'Speed', back: 'settings' },
  fit: { title: 'Picture', back: 'settings' },
  sleep: { title: 'Sleep timer', back: 'settings' },
  quality: { title: 'Quality', back: 'settings' },
}

type Choice = TrackOption & { onPress: () => void }

export type PlayerMenuProps = {
  page: PlayerMenuPage
  top: number
  right: number
  maxHeight: number
  onPage: (page: PlayerMenuPage) => void
  onClose: () => void
  audio: Choice[]
  subtitles: Choice[]
  second: Choice[]
  speed: number
  onSpeed: (rate: number) => void
  fit: Choice[]
  sleep: Choice[]
  quality: Choice[]
  delay: number
  onDelay: (seconds: number) => void
  size: number
  onSize: (percent: number) => void
  preset: SubtitleStylePreset
  onPreset: (preset: SubtitleStylePreset) => void
  position: number
  onPosition: (percent: number) => void
  secondPosition: number
  onSecondPosition: (percent: number) => void
  /** Missing when the video has no title to look up. */
  search?: SubtitleTarget
  searchLanguage: string
  onAddFile: () => void
  onDownload: (url: string, language: string) => Promise<unknown>
}

const chosen = (choices: TrackOption[], fallback = 'Off') =>
  choices.find((choice) => choice.selected)?.label ?? fallback

/** One player dropdown. Opening a page resizes it in place instead of opening another menu. */
export function PlayerMenu(props: PlayerMenuProps) {
  const { page, top, right, onClose } = props
  const still = !useContext(MotionAllowed) || tv
  // Escape opens this page without motion. Choosing any page with the pointer clears it.
  const [stillPage, setStillPage] = useState<PlayerMenuPage | null>(null)
  const instant = still || stillPage === page
  const onPage = (next: PlayerMenuPage) => {
    setStillPage(null)
    props.onPage(next)
  }
  const maxHeight = Math.min(MAX_HEIGHT, props.maxHeight)
  const colors = useColors()
  const { title, back } = pages[page]
  const root = useRef<ViewRef>(null)
  const panel = useRef<ViewRef>(null)
  const body = useRef<ViewRef>(null)
  const content = useRef<ViewRef>(null)
  const actions = useRef<ViewRef>(null)
  const scroll = useRef({ y: 0, lastMove: 0 })
  useLayoutEffect(() => { scroll.current = { y: 0, lastMove: 0 } }, [page])
  const [natural, setNatural] = useState(0)
  const [footer, setFooter] = useState(0)
  const keyboard = useDesktopInteraction(root, {
    focusable: true,
    showsFocusRing: false,
    onKeyDown: ({ code }) => {
      if (code !== ESCAPE) return false
      if (back) {
        setStillPage(back)
        props.onPage(back)
      } else onClose()
      return true
    },
  })
  useEffect(() => {
    keyboard.current?.focus()
  }, [keyboard])

  // Pages change height as tracks and search results arrive, so measure after every pass.
  useLayoutEffect(() => {
    const measure = () => {
      const height = content.current?.getFrame().height ?? 0
      if (height > 0) setNatural(height)
      setFooter(actions.current?.getFrame().height ?? 0)
    }
    measure()
    const frame = requestAnimationFrame(measure)
    return () => cancelAnimationFrame(frame)
  })

  const available = maxHeight - HEADER - footer - 6
  const viewport = Math.min(natural, available)
  const height = useMorph(natural > 0 ? HEADER + viewport + footer + 6 : 0, instant)
  const shown = height > 0

  const entered = useRef(false)
  useLayoutEffect(() => {
    const node = panel.current
    if (!node || !shown) return
    const settle = () => {
      node.setTranslation(0, 0, 0)
      node.opacity = 1
    }
    if (still || entered.current) return settle()
    entered.current = true
    node.setTranslation(0, -4, 0)
    node.opacity = 0
    const motion = node.animate(0.14, AnimationCurve.EaseOut, settle)
    motion.startAnimation()
    return () => motion.stopAnimation(true)
  }, [shown, still])

  const shownPage = useRef(page)
  useLayoutEffect(() => {
    const node = body.current
    const changed = shownPage.current !== page
    shownPage.current = page
    if (!node) return
    if (instant || !changed) {
      node.opacity = 1
      return
    }
    node.opacity = 0
    const motion = node.animate(0.16, AnimationCurve.EaseOut, () => {
      node.opacity = 1
    })
    motion.startAnimation()
    return () => motion.stopAnimation(true)
  }, [page, instant])

  return (
    <View ref={root} layout={fill}>
      <Pressable layout={fill} cursor="default" pressScale={1} pressOpacity={1} onPress={onClose} />
      <View
        ref={panel}
        layout={{
          position: 'absolute',
          top,
          right,
          width: WIDTH,
          height: height || 1,
          overflow: 'hidden',
          borderWidth: 1,
        }}
        style={{
          background: colors.surface,
          borderColor: colors.line,
          cornerRadius: 20,
          boxShadow: colors.shadows.menuShadow,
          opacity: shown ? 1 : 0,
        }}
      >
        <View ref={body} layout={{ position: 'absolute', top: 0, right: 0, width: WIDTH - 2 }}>
          <View layout={{ height: HEADER, alignItems: 'center', justifyContent: 'center' }}>
            <Text weight="bold" fontSize={13} color={colors.ink}>
              {title}
            </Text>
            {back ? (
              <Pressable
                onPress={() => onPage(back)}
                layout={{
                  position: 'absolute',
                  left: 6,
                  top: 7,
                  width: 30,
                  height: 30,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                style={{ cornerRadius: 999 }}
              >
                <Icon source={chevronLeft} size={17} color={colors.ink} />
              </Pressable>
            ) : null}
          </View>
          <ScrollView
            key={page}
            onScroll={({ contentOffset }) => {
              if (contentOffset.y !== scroll.current.y) {
                scroll.current = { y: contentOffset.y, lastMove: Date.now() }
              }
            }}
            layout={{ flex: 0, width: '100%', height: viewport > 0 ? viewport : undefined, maxHeight: available }}
            contentInsetAdjustmentBehavior="never"
            showsVerticalScrollIndicator={natural > viewport + 1}
          >
            <ScrollViewContent layout={{ width: '100%' }}>
              <View ref={content} layout={{ paddingHorizontal: 6 }}>
                <View layout={{ overflow: 'hidden', gap: metrics.groupGap }} style={{ cornerRadius: 14 }}>
                  <PageContent {...props} onPage={onPage} scroll={scroll} />
                </View>
              </View>
            </ScrollViewContent>
          </ScrollView>
          {page === 'subtitles' ? (
            <View ref={actions} layout={{ paddingHorizontal: 6 }}>
              <View layout={{ overflow: 'hidden', gap: metrics.groupGap }} style={{ cornerRadius: 14 }}>
                <SubtitleActions {...props} onPage={onPage} />
              </View>
            </View>
          ) : null}
        </View>
      </View>
    </View>
  )
}

/** Eases the panel between page heights. The first height, and any `instant` one, applies at once. */
function useMorph(height: number, instant: boolean) {
  const [shown, setShown] = useState(height)
  const current = useRef(shown)
  useLayoutEffect(() => {
    const from = current.current
    const apply = (next: number) => {
      current.current = next
      setShown(next)
    }
    if (from === height) return
    if (from === 0 || height === 0 || instant) {
      apply(height)
      return
    }
    const started = Date.now()
    let frame = requestAnimationFrame(function step() {
      const progress = Math.min(1, (Date.now() - started) / MORPH_MS)
      const eased = 1 - (1 - progress) ** 4
      apply(Math.round(from + (height - from) * eased))
      if (progress < 1) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [height, instant])
  return shown
}

function PageContent(props: PlayerMenuProps & { scroll: { current: { lastMove: number } } }) {
  const guarded = (press: () => void) => () => {
    if (Date.now() - props.scroll.current.lastMove > 150) press()
  }
  const tracks = (choices: Choice[]) =>
    choices.map((choice, index) => (
      <FloatingMenuItem
        key={`${choice.label}:${index}`}
        {...choice}
        highlightOnHover={false}
        onPress={guarded(choice.onPress)}
      />
    ))
  const { onPage } = props
  switch (props.page) {
    case 'settings':
      return (
        <>
          <PageRow icon={subtitlesIcon} label="Subtitles" value={chosen(props.subtitles)} onPress={() => onPage('subtitles')} />
          <PageRow icon={headphonesIcon} label="Audio" value={chosen(props.audio, 'Default')} onPress={() => onPage('audio')} />
          <PageRow icon={speedIcon} label="Speed" value={`${props.speed}×`} onPress={() => onPage('speed')} />
          <PageRow icon={fullscreenIcon} label="Picture" value={chosen(props.fit)} onPress={() => onPage('fit')} />
          <PageRow icon={clockIcon} label="Sleep timer" value={chosen(props.sleep)} onPress={() => onPage('sleep')} />
          {props.quality.length ? (
            <PageRow icon={slidersIcon} label="Quality" value={chosen(props.quality, 'Compatible')} onPress={() => onPage('quality')} />
          ) : null}
        </>
      )
    case 'subtitles':
      return tracks(props.subtitles)
    case 'second':
      return tracks(props.second)
    case 'captions':
      return <CaptionSettings {...props} />
    case 'search':
      return props.search ? <SubtitleSearch {...props} search={props.search} guarded={guarded} /> : null
    case 'audio':
      return tracks(props.audio)
    case 'speed':
      return (
        <Choices
          choices={SPEEDS.map((rate) => ({
            label: rate === 1 ? 'Normal' : `${rate}×`,
            selected: Math.abs(props.speed - rate) < 0.01,
            onPress: () => props.onSpeed(rate),
          }))}
        />
      )
    case 'fit':
      return <Choices choices={props.fit} />
    case 'sleep':
      return <Choices choices={props.sleep} />
    case 'quality':
      return <Choices choices={props.quality} />
  }
}

/** Stays below the track list, so a long list never pushes it out of reach. */
function SubtitleActions(props: PlayerMenuProps) {
  const { onPage } = props
  return (
    <>
      <Divider />
      {props.subtitles.length > 2 ? (
        <PageRow icon={subtitlesIcon} label="Second subtitles" value={chosen(props.second)} onPress={() => onPage('second')} />
      ) : null}
      {tv ? null : (
        <FloatingMenuItem icon={folderIcon} label="Add subtitle file…" onPress={props.onAddFile} />
      )}
      {props.search ? (
        <PageRow icon={searchIcon} label="Search subtitles" onPress={() => onPage('search')} />
      ) : null}
      <PageRow icon={settingsIcon} label="Subtitle settings" onPress={() => onPage('captions')} />
    </>
  )
}

function Choices({ choices }: { choices: Choice[] }) {
  return choices.map((choice, index) => <FloatingMenuItem key={index} {...choice} />)
}

function PageRow(props: {
  icon: Parameters<typeof Icon>[0]['source']
  label: string
  value?: string
  onPress: () => void
}) {
  const colors = useColors()
  return (
    <FloatingMenuItem {...props}>
      <Icon source={chevronRight} size={13} color={colors.muted} />
    </FloatingMenuItem>
  )
}

function Divider() {
  const colors = useColors()
  return <View layout={{ height: 1, marginVertical: 4, marginHorizontal: 8 }} style={{ background: colors.line }} />
}

function Setting({ label, children }: { label: string; children: ReactNode }) {
  const colors = useColors()
  return (
    <View layout={{ gap: 8, paddingHorizontal: 8, paddingBottom: 14 }}>
      <Text weight="medium" fontSize={12} color={colors.muted}>
        {label}
      </Text>
      {children}
    </View>
  )
}

function CaptionSettings(props: PlayerMenuProps) {
  const colors = useColors()
  const nearest = SIZES.reduce((best, size) =>
    Math.abs(size - props.size) < Math.abs(best - props.size) ? size : best,
  )
  const secondActive = props.second.some((choice, index) => index > 0 && choice.selected)
  return (
    <>
      <Setting label="Size">
        <View layout={{ flexDirection: 'row', gap: 6 }}>
          {SIZES.map((size, index) => (
            <Pressable
              key={size}
              onPress={() => props.onSize(size)}
              layout={{ flex: 1, height: 44, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5 }}
              style={{
                background: colors.tonal,
                borderColor: size === nearest ? colors.ink : 'transparent',
                cornerRadius: 14,
              }}
            >
              <Text weight="bold" fontSize={11 + index * 3.5} color={colors.ink}>
                Aa
              </Text>
            </Pressable>
          ))}
        </View>
      </Setting>
      <Setting label="Style">
        <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {SUBTITLE_STYLES.map((style) => (
            <Chip
              key={style.id}
              label={style.label}
              outlined={false}
              selected={style.id === props.preset}
              onPress={() => props.onPreset(style.id)}
            />
          ))}
        </View>
      </Setting>
      <Setting label="Sync">
        <Nudge
          value={`${props.delay > 0 ? '+' : ''}${props.delay.toFixed(1)} s`}
          steps={[-0.5, -0.1, 0.1, 0.5]}
          onStep={(step) => props.onDelay(Math.round((props.delay + step) * 10) / 10)}
          onReset={props.delay ? () => props.onDelay(0) : undefined}
        />
      </Setting>
      <Setting label="Position">
        <Nudge
          value={props.position ? `${props.position}% up` : 'Bottom'}
          steps={[-5, 5]}
          onStep={(step) => props.onPosition(Math.max(0, Math.min(50, props.position + step)))}
          onReset={props.position ? () => props.onPosition(0) : undefined}
        />
      </Setting>
      {secondActive ? (
        <Setting label="Second subtitle position">
          <Nudge
            value={props.secondPosition ? `${props.secondPosition}% down` : 'Top'}
            steps={[-5, 5]}
            onStep={(step) => props.onSecondPosition(Math.max(0, Math.min(50, props.secondPosition + step)))}
            onReset={props.secondPosition ? () => props.onSecondPosition(0) : undefined}
          />
        </Setting>
      ) : null}
    </>
  )
}

/** Step buttons around a fixed-width value. Pressing the value resets it. */
function Nudge({
  value,
  steps,
  onStep,
  onReset,
}: {
  value: string
  steps: number[]
  onStep: (step: number) => void
  onReset?: () => void
}) {
  const colors = useColors()
  const button = (step: number) => (
    <Pressable
      key={step}
      onPress={() => onStep(step)}
      layout={{ width: 46, height: 32, alignItems: 'center', justifyContent: 'center' }}
      style={{ background: colors.tonal, cornerRadius: 999 }}
    >
      <Text weight="bold" fontSize={12} color={colors.ink}>
        {`${step > 0 ? '+' : '−'}${Math.abs(step)}`}
      </Text>
    </Pressable>
  )
  return (
    <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      {steps.filter((step) => step < 0).map(button)}
      <Pressable
        onPress={onReset}
        disabled={!onReset}
        layout={{ flex: 1, height: 32, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}
      >
        <Text weight="bold" fontSize={13} color={colors.ink} textAlign="center">
          {value}
        </Text>
      </Pressable>
      {steps.filter((step) => step > 0).map(button)}
    </View>
  )
}

function SubtitleSearch({
  guarded,
  search,
  searchLanguage,
  onDownload,
  onPage,
}: PlayerMenuProps & { search: SubtitleTarget; guarded: (press: () => void) => () => void }) {
  const colors = useColors()
  const [groups, setGroups] = useState<SubtitleGroup[] | null>(null)
  const [language, setLanguage] = useState('')
  const [all, setAll] = useState(false)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')
  const { title, season, episode } = search
  useEffect(() => {
    const request = new AbortController()
    searchSubtitles({ title, season, episode }, searchLanguage, request.signal)
      .then((found) => {
        if (request.signal.aborted) return
        setGroups(found)
        setLanguage(found[0]?.language ?? '')
      })
      .catch(() => {
        if (request.signal.aborted) return
        setGroups([])
        setMessage('OpenSubtitles is not available right now.')
      })
    return () => request.abort()
  }, [title, season, episode, searchLanguage])

  const results = groups?.find((group) => group.language === language)?.results ?? []
  const download = (url: string, id: string, code: string) => {
    if (busy) return
    setBusy(id)
    setMessage('')
    onDownload(url, subtitleLanguageCode(code))
      .then(() => onPage('subtitles'))
      .catch(() => {
        setBusy('')
        setMessage('This subtitle could not be downloaded. Try another one.')
      })
  }

  if (!groups)
    return (
      <View layout={{ height: 220, alignItems: 'center', justifyContent: 'center' }}>
        <FluxSpinner size={22} />
      </View>
    )
  return (
    <View layout={{ gap: 8, paddingBottom: 6 }}>
      {groups.length > 1 ? (
        <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 6 }}>
          {(all ? groups : groups.slice(0, 6)).map((group) => (
            <Chip
              key={group.language}
              label={group.language}
              outlined={false}
              selected={group.language === language}
              onPress={() => setLanguage(group.language)}
            />
          ))}
          {!all && groups.length > 6 ? (
            <Chip label="More" outlined={false} onPress={() => setAll(true)} />
          ) : null}
        </View>
      ) : null}
      {message || !results.length ? (
        <Text fontSize={12.5} lineHeight={18} color={colors.muted} layout={{ paddingHorizontal: 10, paddingVertical: 6 }}>
          {message || 'No subtitles found.'}
        </Text>
      ) : null}
      <View layout={{ gap: metrics.groupGap }}>
        {results.slice(0, 40).map((result) => (
          <FloatingMenuItem
            key={result.id}
            label={result.name === `Subtitle ${result.id}` ? `${language} · OpenSubtitles #${result.id}` : result.name}
            value={busy === result.id ? 'Downloading…' : undefined}
            onPress={guarded(() => download(result.url, result.id, result.language))}
          />
        ))}
      </View>
    </View>
  )
}
