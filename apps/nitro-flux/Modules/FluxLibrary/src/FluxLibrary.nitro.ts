import { Android, iOS, type HybridObject } from 'nitro-core'

export * from '#nitro/FluxLibrary'

/** Native folder picking and recursive video scanning for the local library. */
@iOS({ language: 'swift', implementation: { className: 'HybridFluxLibrary' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridFluxLibrary' } })
export declare class FluxLibrary extends HybridObject {
  public constructor()
  /** Opens the system folder picker. Resolves with an empty string when cancelled. */
  pickFolder(): Promise<string>
  /**
   * Recursively scans a picked folder and resolves with a JSON array of
   * `{ uri, name, relativePath, size, modifiedAt }` video files.
   */
  scanFolder(uri: string): Promise<string>
}
