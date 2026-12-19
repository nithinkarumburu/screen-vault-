// Pure sync mapping + merge logic for Supabase library sync.
// No React Native / Supabase imports here, so it stays unit-testable.
import type { Format, Status, TitleItem } from './logic';

// Same normalisation as logic.ts normalizeTitle (kept local so this
// module stays importable by plain Node for tests).
const normalizeTitle = (s: string): string =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');

// One row of public.library_items (schema v2). See
// supabase-schema-v2.sql — the user must run it before sync works.
export interface LibraryRow {
  user_id: string;
  client_id: string;
  title: string;
  format: Format;
  status: Status;
  year: number | null;
  personal_rating: number | null;
  community_rating: number | null;
  genres: string[];
  platform: string;
  synopsis: string;
  notes: string;
  creator: string;
  runtime: string;
  progress: string;
  tags: string[];
  poster_url: string;
  source: string;
  favourite: boolean;
  demo: boolean;
  date_added: string | null;
  date_started: string | null;
  date_finished: string | null;
  deleted_at: string | null;
  updated_at: string;
}

// A local delete waiting to propagate. Keeps the item snapshot so the
// tombstone upsert still satisfies the table's NOT NULL columns.
export interface Tombstone {
  item: TitleItem;
  deletedAt: string;
}

export function itemToRow(item: TitleItem, userId: string, deletedAt: string | null = null): LibraryRow {
  return {
    user_id: userId,
    client_id: item.id,
    title: item.title,
    format: item.format,
    status: item.status,
    year: item.year ?? null,
    personal_rating: item.personalRating ?? null,
    community_rating: item.communityRating ?? null,
    genres: item.genres ?? [],
    platform: item.platform ?? '',
    synopsis: item.synopsis ?? '',
    notes: item.notes ?? '',
    creator: item.creator ?? '',
    runtime: item.runtime ?? '',
    progress: item.progress ?? '',
    tags: item.tags ?? [],
    poster_url: item.posterUrl ?? '',
    source: item.source ?? '',
    favourite: !!item.favourite,
    demo: !!item.demo,
    date_added: item.dateAdded ?? null,
    date_started: item.dateStarted ?? null,
    date_finished: item.dateFinished ?? null,
    deleted_at: deletedAt,
    // A tombstone's updated_at is the delete time so last-write-wins
    // comparisons against other devices' edits are correct.
    updated_at: deletedAt ?? item.updatedAt,
  };
}

export function rowToItem(row: LibraryRow): TitleItem {
  return {
    id: row.client_id,
    title: row.title,
    format: row.format,
    status: row.status,
    year: row.year ?? undefined,
    // PostgREST returns numeric columns as numbers, but be tolerant.
    personalRating: row.personal_rating == null ? undefined : Number(row.personal_rating),
    communityRating: row.community_rating == null ? undefined : Number(row.community_rating),
    genres: row.genres ?? [],
    platform: row.platform ?? '',
    synopsis: row.synopsis ?? '',
    notes: row.notes ?? '',
    creator: row.creator ?? '',
    runtime: row.runtime ?? '',
    progress: row.progress ?? '',
    tags: row.tags ?? [],
    posterUrl: row.poster_url ?? '',
    source: row.source ?? '',
    favourite: !!row.favourite,
    demo: row.demo || undefined,
    dateAdded: row.date_added ?? row.updated_at,
    dateStarted: row.date_started ?? undefined,
    dateFinished: row.date_finished ?? undefined,
    updatedAt: row.updated_at,
  };
}

const time = (iso: string | null | undefined): number => {
  const t = iso ? new Date(iso).getTime() : NaN;
  return Number.isFinite(t) ? t : 0;
};

export interface MergeResult {
  library: TitleItem[];
  // Tombstones still to push (local deletes newer than the remote row).
  tombstones: Tombstone[];
  addedFromRemote: number;
  updatedFromRemote: number;
  removedByRemote: number;
}

/**
 * Merge the local library with remote rows, last-write-wins per item
 * by updated_at. Local demo titles never sync and are kept as-is.
 * Remote rows matching a local title by normalised title+format+year
 * (different client_id, e.g. added on another device before first
 * sync) are adopted under the remote client_id to avoid duplicates.
 */
export function mergeLibraries(
  local: TitleItem[],
  remoteRows: LibraryRow[],
  localTombstones: Tombstone[],
): MergeResult {
  const demo = local.filter((i) => i.demo);
  const byId = new Map<string, TitleItem>();
  for (const item of local) if (!item.demo) byId.set(item.id, item);

  const tombById = new Map<string, Tombstone>();
  for (const t of localTombstones) if (!t.item.demo) tombById.set(t.item.id, t);

  let addedFromRemote = 0;
  let updatedFromRemote = 0;
  let removedByRemote = 0;

  for (const row of remoteRows) {
    if (!row.client_id || row.demo) continue;
    const remoteItem = rowToItem(row);
    let localItem = byId.get(row.client_id);

    // Same title added independently on two devices: adopt remote id.
    if (!localItem && !row.deleted_at) {
      const match = [...byId.values()].find(
        (i) => normalizeTitle(i.title) === normalizeTitle(row.title) &&
          i.format === row.format &&
          (i.year === undefined || row.year == null || i.year === row.year),
      );
      if (match) {
        byId.delete(match.id);
        localItem = match;
      }
    }

    const tomb = tombById.get(row.client_id) ??
      (localItem ? tombById.get(localItem.id) : undefined);

    if (row.deleted_at) {
      const deletedAt = time(row.deleted_at);
      if (localItem && time(localItem.updatedAt) > deletedAt) {
        // Edited locally after the remote delete: keep it, resurrect
        // under the remote client_id on the next push.
        byId.set(row.client_id, { ...localItem, id: row.client_id });
        if (tomb) tombById.delete(tomb.item.id);
      } else {
        if (localItem) { byId.delete(localItem.id); removedByRemote++; }
        if (tomb) tombById.delete(tomb.item.id);
      }
      continue;
    }

    if (tomb && time(tomb.deletedAt) >= time(row.updated_at)) {
      // Local delete is newer: item stays deleted, tombstone pushes.
      if (localItem) byId.delete(localItem.id);
      continue;
    }
    if (tomb) tombById.delete(tomb.item.id);

    if (!localItem) {
      byId.set(row.client_id, remoteItem);
      addedFromRemote++;
    } else if (time(row.updated_at) > time(localItem.updatedAt)) {
      byId.set(row.client_id, remoteItem);
      updatedFromRemote++;
    } else {
      // Local copy is newer (or equal): keep it, under the remote
      // client_id so the push upserts the same row.
      byId.set(row.client_id, { ...localItem, id: row.client_id });
    }
  }

  // Local tombstones for items that are back in the library (undo)
  // and newer than the delete are stale.
  for (const [id, tomb] of [...tombById]) {
    const item = byId.get(id);
    if (item && time(item.updatedAt) > time(tomb.deletedAt)) tombById.delete(id);
    else if (item) byId.delete(id);
  }

  return {
    library: [...demo, ...byId.values()],
    tombstones: [...tombById.values()],
    addedFromRemote,
    updatedFromRemote,
    removedByRemote,
  };
}
