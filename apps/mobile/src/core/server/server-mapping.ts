/**
 * Pure mapping from Flux Server API payloads to the mobile catalog shapes:
 * server ids are shifted into the server id range (`ids.ts`) and the server's
 * `/api/` media paths are resolved by the caller-supplied `media` mapper.
 */

import type {
  ItemCard as ApiItemCard,
  Playability as ApiPlayability,
  TitleDetail as ApiTitleDetail,
} from "@flux/api-client/types";
import type {
  ItemCard,
  Playability,
  TitleDetail,
} from "@/core/library/catalog-api";
import { SERVER_ID_OFFSET, isServerId, serverFileId, serverItemId } from "@/core/server/ids";

/** The server's own id for a shifted mobile id; throws for local ids. */
export function localId(id: number) {
  if (id < SERVER_ID_OFFSET) throw new Error("Not a Flux Server item.");
  return id - SERVER_ID_OFFSET;
}

/** The server detail key for a mobile id, numeric string or public id. */
export function detailId(id: string | number) {
  if (typeof id === "number") return localId(id);
  if (/^\d+$/.test(id)) {
    const number = Number(id);
    return isServerId(number) ? localId(number) : number;
  }
  return id;
}

type CardMapper = (card: ApiItemCard) => ItemCard;
type MediaMapper = (path: string | null | undefined) => string | null;

/** Map a server title page; `card` must also register the cards it maps. */
export function mapServerDetail(
  raw: ApiTitleDetail,
  card: CardMapper,
  media: MediaMapper,
): TitleDetail {
  return {
    ...raw,
    item: card(raw.item),
    episodes: raw.episodes?.map(card) ?? null,
    seasons:
      raw.seasons?.map((season) => ({
        ...season,
        id: serverItemId(season.id),
      })) ?? null,
    file: raw.file
      ? {
          ...raw.file,
          fileId: serverFileId(raw.file.fileId),
          itemId:
            raw.file.itemId == null ? null : serverItemId(raw.file.itemId),
        }
      : null,
    cast: raw.cast.map((person) => ({
      ...person,
      photo: media(person.photo),
    })),
  };
}

/** Map a server playback answer, shifting every file and item id. */
export function mapServerPlayability(
  raw: ApiPlayability,
  card: CardMapper,
): Playability {
  return {
    ...raw,
    fileId: serverFileId(raw.fileId),
    itemId: raw.itemId == null ? null : serverItemId(raw.itemId),
    parentItemId:
      raw.parentItemId == null ? null : serverItemId(raw.parentItemId),
    nextFileId:
      raw.nextFileId == null ? null : serverFileId(raw.nextFileId),
    next: raw.next
      ? {
          ...raw.next,
          fileId: serverFileId(raw.next.fileId),
          itemId: serverItemId(raw.next.itemId),
        }
      : null,
    versions: raw.versions?.map((version) => ({
      ...version,
      fileId: serverFileId(version.fileId),
    })),
    episodes: raw.episodes?.map(card),
  };
}
