import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import type { ViewRef } from 'nitro-ui-renderer'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { RootStackParamList } from './navigation'

export function usePlayerLayout(player: { setFullscreen(landscape: boolean): void }) {
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>()
  const frame = useRef<ViewRef | null>(null)
  const closing = useRef(false)
  const cancel = useRef<() => void>(() => {})
  const [ready, setReady] = useState(false)

  const rotate = useCallback((landscape: boolean, done: () => void) => {
    cancel.current()
    player.setFullscreen(landscape)
    const deadline = Date.now() + 1500
    let animation: number
    const check = () => {
      const size = frame.current?.getFrame()
      if ((size && size.width > 0 && size.height > 0 && (size.width > size.height) === landscape) || Date.now() >= deadline) {
        done()
        return
      }
      animation = requestAnimationFrame(check)
    }
    animation = requestAnimationFrame(check)
    cancel.current = () => cancelAnimationFrame(animation)
  }, [player])

  const close = useCallback(() => {
    if (closing.current) return
    closing.current = true
    setReady(false)
    rotate(false, () => navigation.goBack())
  }, [navigation, rotate])

  useLayoutEffect(() => {
    rotate(true, () => setReady(true))
    navigation.setOptions({ onAndroidBackPress: close })
    return () => {
      cancel.current()
      player.setFullscreen(false)
    }
  }, [player, navigation, rotate, close])

  return { frame, ready, close }
}
