import { desktop } from '@/desktop'
import { AndroidInput } from 'app-fluxvideo'
import { Platform } from 'nitro-ui-core'
import { TextInput, type TextInputProps, type TextInputRef } from 'nitro-ui-renderer'
import { useCallback, type RefObject } from 'react'

type FormInputProps = Omit<TextInputProps, 'ref'> & {
  kind: 'password' | 'pin' | 'number' | 'url' | 'username' | 'search'
  ref?: RefObject<TextInputRef | null>
}

export function FormInput({ kind, ref, ...props }: FormInputProps) {
  const attach = useCallback((input: TextInputRef | null) => {
    if (input && !desktop && Platform.OS === 'android') AndroidInput.configure(input, kind)
    if (ref) ref.current = input
  }, [kind, ref])
  // NitroUI reads defaultValue once. Pairing code and username share a position in the form.
  return <TextInput {...props} key={kind} ref={attach} />
}
