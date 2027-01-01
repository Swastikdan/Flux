import { FluxStorage } from 'app-fluxstorage'
import { isDesktopSupported } from 'nitro-ui-desktop'
import { openWebURL } from '@/links'
import { previewOptions, trailerDocument } from '@/preview'

/** Plays a trailer inside the Mac window. Phones and TVs hand it to their YouTube app. */
export async function openTrailer(key: string) {
  if (!isDesktopSupported())
    return openWebURL(`https://www.youtube.com/watch?v=${encodeURIComponent(key)}`)
  await new Promise<void>((resolve, reject) => {
    FluxStorage.openPreview(trailerDocument(key), JSON.stringify(previewOptions), (event) => {
      if (event === 'closed') resolve()
      else if (event === 'error') reject(new Error('Unable to open the player'))
    })
  })
}
