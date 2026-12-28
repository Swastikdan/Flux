import { useLabs, updateLabs } from '@/labs'

export function useFollow(id: number, name: string) {
  const { people } = useLabs()
  const following = people.some((p) => p.id === id)
  return {
    following,
    toggle: () => {
      if (id > 0)
        updateLabs({
          people: following ? people.filter((p) => p.id !== id) : [...people, { id, name }],
        })
    },
  }
}
