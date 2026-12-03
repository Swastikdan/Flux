import { View } from 'nitro-ui-renderer'
import { useMemo } from 'react'
import { useColors } from '../theme'
import { Pressable } from './Pressable'

export function Toggle({
  value,
  onValueChange,
  disabled = false,
}: {
  value: boolean
  onValueChange: (value: boolean) => void
  disabled?: boolean
}) {
  const colors = useColors()
  const press = useMemo(() => () => onValueChange(!value), [onValueChange, value])
  return (
    <Pressable
      onPress={press}
      disabled={disabled}
      layout={{
        width: 50,
        height: 31,
        padding: 3,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: value ? 'flex-end' : 'flex-start',
      }}
      style={{ background: value ? colors.brand : colors.hover, cornerRadius: 999, opacity: disabled ? 0.4 : 1 }}
    >
      <View
        layout={{ width: 25, height: 25 }}
        style={{
          background: value ? colors.onBrand : colors.ink,
          cornerRadius: 999,
          opacity: value ? 1 : 0.75,
        }}
      />
    </Pressable>
  )
}
