import { Android, type HybridObject } from 'nitro-core'
import type { TextInput } from 'nitro-ui-renderer/hybrids'

export * from '#nitro/AndroidInput'

/** Configure the native editor behind a NitroUI text field before it receives focus. */
@Android({ language: 'kotlin', implementation: { className: 'HybridAndroidInput' } })
export declare class AndroidInput extends HybridObject {
  static configure(input: TextInput, kind: string): void
}
