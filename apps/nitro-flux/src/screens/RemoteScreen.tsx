import { View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useState } from 'react'
import castIcon from '../assets/icons/cast.svg'
import chevronDown from '../assets/icons/chevron-down.svg'
import chevronLeft from '../assets/icons/chevron-left.svg'
import chevronRight from '../assets/icons/chevron-right.svg'
import chevronUp from '../assets/icons/chevron-up.svg'
import pauseIcon from '../assets/icons/pause.svg'
import playIcon from '../assets/icons/play.svg'
import skipBackIcon from '../assets/icons/skip-back.svg'
import skipForwardIcon from '../assets/icons/skip-forward.svg'
import volumeIcon from '../assets/icons/volume.svg'
import { CircleButton, PrimaryButton } from '../components/Buttons'
import { Icon } from '../components/Icon'
import { Poster } from '../components/Poster'
import { Pressable } from '../components/Pressable'
import { PageHeader } from '../components/Screen'
import { Text } from '../components/Text'
import { getTitle } from '../data/catalog'
import type { RootStackParamList } from '../navigation'
import { useApp } from '../state'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

export function RemoteScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { preferences } = useApp()
  const [playing, setPlaying] = useState(true)
  const [device, setDevice] = useState('Living Room')
  const [volume, setVolume] = useState(62)
  const title = getTitle('severance')

  const dpad = (direction: 'up' | 'down' | 'left' | 'right') => {
    if (direction === 'left' || direction === 'right') {
      setVolume((value) => Math.min(100, Math.max(0, value + (direction === 'right' ? 5 : -5))))
    }
  }

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader
        title="Remote"
        subtitle={preferences.connected ? 'Controlling Living Room' : 'Server offline'}
        onBack={() => navigation.goBack()}
        right={<CircleButton icon={castIcon} onPress={() => {}} size={40} iconSize={18} />}
      />
      <View layout={{ flex: 1, paddingHorizontal: 20, paddingBottom: insets.bottom + 20, gap: 16 }}>
        <View layout={{ flexDirection: 'row', gap: 8 }}>
          {['Living Room', 'Bedroom'].map((name) => (
            <Pressable
              key={name}
              onPress={() => setDevice(name)}
              layout={{ flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
              style={{ background: device === name ? colors.brand : colors.surface, cornerRadius: 999 }}
            >
              <Text weight="bold" fontSize={13} color={device === name ? colors.onBrand : colors.ink}>{name}</Text>
            </Pressable>
          ))}
        </View>

        <View layout={{ flexDirection: 'row', gap: 14, padding: 14 }} style={{ background: colors.surface, cornerRadius: 18 }}>
          {title ? <Poster title={title} width={96} height={136} radius={10} /> : null}
          <View layout={{ flex: 1, justifyContent: 'center', gap: 6 }}>
            <Text weight="medium" fontSize={11} color={colors.muted}>NOW PLAYING · {device.toUpperCase()}</Text>
            <Text weight="bold" fontSize={19} lineHeight={23} color={colors.ink}>{title?.name ?? 'Nothing playing'}</Text>
            <Text weight="regular" fontSize={12} color={colors.muted}>S2 E3 · Who Is Alive?</Text>
            <View layout={{ height: 4, overflow: 'hidden', marginTop: 4 }} style={{ background: colors.hover, cornerRadius: 999 }}>
              <View layout={{ height: 4, width: '62%' }} style={{ background: colors.brand, cornerRadius: 999 }} />
            </View>
          </View>
        </View>

        <View layout={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 24, paddingVertical: 10 }}>
          <CircleButton icon={skipBackIcon} onPress={() => {}} size={50} iconSize={20} />
          <CircleButton
            icon={playing ? pauseIcon : playIcon}
            onPress={() => setPlaying((value) => !value)}
            size={68}
            iconSize={26}
            background={colors.brand}
            color={colors.onBrand}
          />
          <CircleButton icon={skipForwardIcon} onPress={() => {}} size={50} iconSize={20} />
        </View>

        <View layout={{ alignItems: 'center', gap: 6 }}>
          <View layout={{ flexDirection: 'row', gap: 6 }}>
            <Pressable onPress={() => dpad('up')} layout={{ padding: 10 }}>
              <Icon source={chevronUp} size={24} color={colors.muted} />
            </Pressable>
          </View>
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 22 }}>
            <Pressable onPress={() => dpad('left')} layout={{ padding: 10 }}>
              <Icon source={chevronLeft} size={24} color={colors.muted} />
            </Pressable>
            <Pressable
              onPress={() => setPlaying((value) => !value)}
              layout={{ width: 64, height: 64, alignItems: 'center', justifyContent: 'center' }}
              style={{ background: colors.surface, cornerRadius: 999 }}
            >
              <Text weight="black" fontSize={15} color={colors.ink}>OK</Text>
            </Pressable>
            <Pressable onPress={() => dpad('right')} layout={{ padding: 10 }}>
              <Icon source={chevronRight} size={24} color={colors.muted} />
            </Pressable>
          </View>
          <Pressable onPress={() => dpad('down')} layout={{ padding: 10 }}>
            <Icon source={chevronDown} size={24} color={colors.muted} />
          </Pressable>
        </View>

        <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }} style={{ background: colors.surface, cornerRadius: 18 }}>
          <Icon source={volumeIcon} size={20} color={colors.muted} />
          <View layout={{ flex: 1, height: 5, overflow: 'hidden' }} style={{ background: colors.hover, cornerRadius: 999 }}>
            <View layout={{ height: 5, width: `${volume}%` }} style={{ background: colors.brand, cornerRadius: 999 }} />
          </View>
          <Text weight="medium" fontSize={12} color={colors.muted} layout={{ width: 32 }}>{`${volume}%`}</Text>
        </View>

        <View layout={{ flex: 1 }} />
        <PrimaryButton label="Stop playback" onPress={() => setPlaying(false)} />
      </View>
    </View>
  )
}
