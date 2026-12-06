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
  deleteVideo(rootUri: string, fileUri: string): Promise<string>
  discoverServers(): Promise<string>
  serverCertificate(address: string): Promise<string>
  trustServer(address: string, fingerprint: string): Promise<string>
  requestServer(address: string, options: string): Promise<string>
  requestServerArtwork(address: string, token: string): Promise<ArrayBuffer>
  isOnline(): boolean
  installedBuild(): number
  installUpdate(url: string, sha256: string): Promise<string>
  movyCredentials(): Promise<string>
  checkDownloadFolder(uri: string): Promise<string>
  enqueueVideo(url: string, name: string, wifiOnly: boolean): Promise<string>
  videoDownloadStatus(id: string): Promise<string>
  saveVideoDownload(id: string, folderUri: string, relativePath: string): Promise<string>
  removeVideoDownload(id: string): Promise<string>
}
