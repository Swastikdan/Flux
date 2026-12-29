import { expect, test } from 'bun:test'
import { createDockScroll } from '@/dock-scroll'

test('slow scroll hides once and a short reversal restores the dock mid-list', () => {
  const dock = createDockScroll()
  const events: boolean[] = []
  dock.activate((hidden) => events.push(hidden))
  for (let y = 0; y < 100; y++) dock.scroll(y)
  for (const y of [99, 98, 99, 96, 100, 94]) dock.scroll(y)
  expect(events).toEqual([false, true])
  for (const y of [93, 90, 88, 89, 87]) dock.scroll(y)
  expect(events).toEqual([false, true, false])
  dock.scroll(130)
  dock.scroll(0)
  expect(events).toEqual([false, true, false, true, false])
})

test('overscroll, repeated offsets and tiny movements do not hide the dock', () => {
  const dock = createDockScroll()
  const events: boolean[] = []
  dock.activate((hidden) => events.push(hidden))
  for (const y of [-80, -40, 0, 3, 3, NaN, 4, 10, 8, 0]) dock.scroll(y)
  expect(events).toEqual([false])
})

test('tab switches and sheets reset direction and ignore inactive momentum', () => {
  const a = createDockScroll()
  const b = createDockScroll()
  const events: boolean[] = []
  const notify = (hidden: boolean) => events.push(hidden)
  const leave = a.activate(notify)
  a.scroll(300)
  leave()
  const pause = b.activate(notify)
  a.scroll(800)
  b.scroll(100)
  pause()
  b.scroll(160)
  b.activate(notify)
  b.scroll(161)
  a.scroll(10)
  expect(events).toEqual([false, true, false, true, false])
  b.scroll(200)
  b.scroll(180)
  expect(events.slice(-2)).toEqual([true, false])
})
