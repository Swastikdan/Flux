/**
 * Requesting a new Movy download: account rotation across saved accounts
 * (and an optional auto-created replacement) when one is out of quota or
 * signed out, and building the queued record from the provider's reply.
 */

import { createDownload } from "@/features/movy/lib/api";
import {
  createGeneratedAccount,
  recordReplacement,
  replacementAllowed,
  setActiveAccount,
  updateQuota,
} from "@/features/movy/lib/account";
import { bytesOf, heightOf } from "@/features/movy/lib/quality";
import {
  MovyError,
  type MovyAccountRecord,
  type MovyDownload,
  type MovyDownloadRecord,
  type MovyQualityOption,
  type MovyTitleRef,
} from "@/features/movy/lib/types";

export interface DownloadMeta {
  title: string;
  episodeTitle?: string | null;
  display: string;
  poster: string | null;
}

/** Live account state the request reads and updates as it rotates accounts. */
export interface AccountRotation {
  accounts: () => MovyAccountRecord[];
  apply: (next: MovyAccountRecord[], preferred?: string | null) => void;
  autoCreate: boolean;
  accountCap: number;
}

/** User-facing text for a provider or download error. */
export function errorMessage(error: unknown) {
  if (error instanceof MovyError) {
    if (error.code === "quota") return "The download limit has been reached.";
    if (error.code === "auth") return "The download account is not signed in.";
    if (error.code === "network") return "Could not reach the download source.";
    return error.message;
  }
  return error instanceof Error ? error.message : "Something went wrong.";
}

const accountRejected = (cause: unknown) =>
  cause instanceof MovyError &&
  (cause.code === "auth" || cause.code === "quota");

async function attempt(
  candidate: MovyAccountRecord,
  ref: MovyTitleRef,
  quality: string,
  rotation: AccountRotation,
) {
  try {
    const reply = await createDownload(candidate, ref, quality);
    const quota =
      reply.limit != null && reply.remaining != null
        ? {
            limit: reply.limit,
            used: Math.max(0, reply.limit - reply.remaining),
            remaining: reply.remaining,
            resetAt: reply.resetAt ?? null,
          }
        : candidate.quota;
    const next = await updateQuota(
      rotation.accounts(),
      candidate.username,
      quota,
    );
    rotation.apply(next, candidate.username);
    return reply;
  } catch (cause) {
    if (cause instanceof MovyError && accountRejected(cause)) {
      const limit = candidate.quota?.limit ?? 0;
      const resetAt =
        cause.code === "quota" && cause.retryAfterSeconds
          ? new Date(
              Date.now() + cause.retryAfterSeconds * 1000,
            ).toISOString()
          : candidate.quota?.resetAt ?? null;
      const next = await updateQuota(
        rotation.accounts(),
        candidate.username,
        cause.code === "quota"
          ? { limit, used: limit, remaining: 0, resetAt }
          : { limit: 0, used: 0, remaining: 0, resetAt: null },
      );
      rotation.apply(next, candidate.username);
    }
    throw cause;
  }
}

/**
 * Ask the provider for a signed download URL, starting with `primary` and
 * falling through every account with quota left, then an auto-created
 * replacement when allowed. Non-account errors are thrown immediately.
 */
export async function requestDownload(
  ref: MovyTitleRef,
  quality: string,
  primary: MovyAccountRecord,
  rotation: AccountRotation,
): Promise<{ reply: MovyDownload; account: MovyAccountRecord }> {
  let lastError: unknown = null;
  const primaryHasQuota =
    primary.quota == null || primary.quota.remaining > 0;
  const candidates = [
    ...(primaryHasQuota ? [primary] : []),
    ...rotation.accounts().filter(
      (candidate) =>
        candidate.username !== primary.username &&
        (candidate.quota == null || candidate.quota.remaining > 0),
    ),
  ];
  for (const candidate of candidates) {
    try {
      if (candidate.username !== primary.username) {
        await setActiveAccount(candidate.username);
      }
      return { reply: await attempt(candidate, ref, quality, rotation), account: candidate };
    } catch (cause) {
      lastError = cause;
      if (!accountRejected(cause)) throw cause;
    }
  }
  if (
    rotation.autoCreate &&
    (await replacementAllowed(rotation.accountCap))
  ) {
    try {
      const replacement = await createGeneratedAccount(rotation.accounts(), {
        automatic: true,
      });
      await recordReplacement();
      const next = [...rotation.accounts(), replacement];
      rotation.apply(next, replacement.username);
      return { reply: await attempt(replacement, ref, quality, rotation), account: replacement };
    } catch (cause) {
      lastError = cause;
      if (!accountRejected(cause)) throw cause;
    }
  }
  throw (
    lastError ??
    new MovyError("quota", "The download limit has been reached.")
  );
}

/** The queued record for a granted download. */
export function downloadRecord(
  ref: MovyTitleRef,
  option: MovyQualityOption,
  meta: DownloadMeta,
  reply: MovyDownload,
  accountUsername: string,
): MovyDownloadRecord {
  const height = heightOf(option.quality);
  const id = [
    ref.mediaType,
    ref.tmdbId,
    ref.season ?? 0,
    ref.episode ?? 0,
    height || option.quality,
  ].join(":");
  return {
    id,
    mediaType: ref.mediaType,
    tmdbId: ref.tmdbId,
    imdbId: ref.imdbId,
    year: ref.year,
    season: ref.mediaType === "tv" ? (ref.season ?? 1) : null,
    episode: ref.mediaType === "tv" ? (ref.episode ?? 1) : null,
    title: meta.title || ref.title,
    episodeTitle: meta.episodeTitle ?? null,
    display: meta.display,
    poster: meta.poster,
    quality: reply.quality || option.quality,
    filename: reply.filename,
    accountUsername,
    url: reply.url,
    urlExpiresAt: Date.now() + 6 * 60 * 60_000,
    expectedBytes: bytesOf(option.size ?? option.quality),
    bytes: 0,
    status: "queued",
    progress: 0,
    strategy: null,
    chunks: null,
    resumeData: null,
    etag: null,
    lastModified: null,
    error: null,
    createdAt: Date.now(),
    completedAt: null,
    libraryUri: null,
    libraryFileId: null,
  };
}
