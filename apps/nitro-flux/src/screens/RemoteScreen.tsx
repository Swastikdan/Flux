import { View } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import castIcon from '../assets/icons/cast.svg'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/Screen'
import type { RootStackParamList } from '../navigation'
import { useColors } from '../theme'

export function RemoteScreen() {
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>()
  const colors = useColors()
  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title="Remote" onBack={() => navigation.goBack()} />
      <EmptyState icon={castIcon} title="Remote control is unavailable in Flux Beta" />
    </View>
  )
}
