// Pure, testable logic for Screen Vault. No React Native imports here.

export type Format = 'Movie' | 'Series' | 'Anime' | 'Book' | 'Manga' | 'Game';
export type Status =
  | 'To Watch' | 'To Read' | 'To Play' | 'Wishlist'
  | 'Watching' | 'Reading' | 'Playing'
  | 'Completed' | 'On Hold' | 'Dropped';

export const FORMATS: Format[] = ['Movie', 'Series', 'Anime', 'Book', 'Manga', 'Game'];

export interface TitleItem {
  id: string;
  title: string;
  format: Format;
  status: Status;
  year?: number;
  personalRating?: number;
  communityRating?: number;
  genres: string[];
  platform: string;
  synopsis: string;
  notes: string;
  creator: string;
  runtime: string;
  progress: string;
  tags: string[];
  posterUrl: string;
  source: string;
  favourite: boolean;
  demo?: boolean;
  dateAdded: string;
  dateStarted?: string;
  dateFinished?: string;
  updatedAt: string;
}

export interface Match {
  title: string;
  format: Format;
  year?: number;
  genres: string[];
  synopsis: string;
  creator: string;
  runtime: string;
  platform: string;
  posterUrl: string;
  communityRating?: number;
  source: string;
  detailKey?: string; // opaque key the API layer uses to enrich on pick
}

export function uid(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
}

export function normalizeTitle(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

export function statusesForFormat(format: Format): Status[] {
  if (format === 'Book' || format === 'Manga')
    return ['To Read', 'Reading', 'Completed', 'On Hold', 'Dropped', 'Wishlist'];
  if (format === 'Game')
    return ['To Play', 'Playing', 'Completed', 'On Hold', 'Dropped', 'Wishlist'];
  return ['To Watch', 'Watching', 'Completed', 'On Hold', 'Dropped', 'Wishlist'];
}

export function defaultStatus(format: Format): Status {
  if (format === 'Book' || format === 'Manga') return 'To Read';
  if (format === 'Game') return 'To Play';
  return 'To Watch';
}

export function inProgressStatus(format: Format): Status {
  if (format === 'Book' || format === 'Manga') return 'Reading';
  if (format === 'Game') return 'Playing';
  return 'Watching';
}

export function mapStatus(raw: string, format: Format): Status {
  const s = raw.toLowerCase().trim();
  if (!s) return defaultStatus(format);
  if (/(complete|finished|done|watched|read$|played)/.test(s) && !/to |want|plan/.test(s)) return 'Completed';
  if (/(watching|reading|playing|in progress|current|started)/.test(s)) return inProgressStatus(format);
  if (/(hold|paused)/.test(s)) return 'On Hold';
  if (/(drop|abandon)/.test(s)) return 'Dropped';
  if (/(wish)/.test(s)) return 'Wishlist';
  return defaultStatus(format);
}

export function mapFormat(raw: string): Format | null {
  const s = raw.toLowerCase().trim();
  if (!s) return null;
  if (/(anime)/.test(s)) return 'Anime';
  if (/(manga|manhwa|manhua|comic|graphic novel)/.test(s)) return 'Manga';
  if (/(book|novel|ebook|audiobook)/.test(s)) return 'Book';
  if (/(game|video ?game|ps[45]|xbox|switch|steam|pc)/.test(s)) return 'Game';
  if (/(series|tv|show|web ?series|season)/.test(s)) return 'Series';
  if (/(movie|film|cinema)/.test(s)) return 'Movie';
  return null;
}

export function isInProgress(item: TitleItem): boolean {
  return item.status === 'Watching' || item.status === 'Reading' || item.status === 'Playing';
}
export function isOnList(item: TitleItem): boolean {
  return ['To Watch', 'To Read', 'To Play', 'Wishlist'].includes(item.status);
}

// ---------- CSV / TSV parsing ----------
export function detectDelimiter(text: string): string {
  const first = text.split(/\r?\n/).find((l) => l.trim().length > 0) ?? '';
  const counts: Record<string, number> = {
    '\t': (first.match(/\t/g) ?? []).length,
    ',': (first.match(/,/g) ?? []).length,
    ';': (first.match(/;/g) ?? []).length,
  };
  let best = ',';
  for (const k of Object.keys(counts)) if (counts[k] > counts[best]) best = k;
  return best;
}

export function parseDelimited(text: string, delimiter?: string): string[][] {
  const delim = delimiter ?? detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; }
        else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(cell); cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim().length > 0)) rows.push(row);
  return rows;
}

export interface ImportCandidate {
  title: string;
  format: Format | null;
  status: string;
  year?: number;
  rating?: number;
  genres: string[];
  platform: string;
  notes: string;
  rowIndex: number;
}

const HEADER_ALIASES: Record<string, string[]> = {
  title: ['name', 'title', 'movie', 'series', 'anime', 'book', 'manga', 'game', 'show', 'film'],
  format: ['format', 'type', 'category', 'media', 'medium'],
  status: ['status', 'state', 'progress status'],
  year: ['year', 'release year', 'released'],
  rating: ['rating', 'score', 'my rating', 'personal rating', 'stars'],
  genres: ['genre', 'genres'],
  platform: ['platform', 'where', 'service', 'streaming'],
  notes: ['notes', 'note', 'comment', 'comments'],
};

export function rowsToCandidates(rows: string[][]): ImportCandidate[] {
  if (rows.length === 0) return [];
  const first = rows[0].map((c) => c.trim().toLowerCase());
  const colMap: Record<string, number> = {};
  let hasHeader = false;
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const idx = first.findIndex((h) => aliases.includes(h));
    if (idx >= 0) { colMap[field] = idx; hasHeader = true; }
  }
  if (!hasHeader) colMap.title = 0;
  if (colMap.title === undefined) colMap.title = 0;
  const dataRows = hasHeader ? rows.slice(1) : rows;
  const out: ImportCandidate[] = [];
  dataRows.forEach((r, i) => {
    const get = (field: string) =>
      colMap[field] !== undefined ? (r[colMap[field]] ?? '').trim() : '';
    const title = get('title');
    if (!title) return;
    const yearNum = parseInt(get('year'), 10);
    const ratingNum = parseFloat(get('rating'));
    out.push({
      title,
      format: mapFormat(get('format')),
      status: get('status'),
      year: Number.isFinite(yearNum) && yearNum > 1800 && yearNum < 2200 ? yearNum : undefined,
      rating: Number.isFinite(ratingNum) && ratingNum >= 0 && ratingNum <= 10 ? ratingNum : undefined,
      genres: get('genres') ? get('genres').split(/[,/|]/).map((g) => g.trim()).filter(Boolean) : [],
      platform: get('platform'),
      notes: get('notes'),
      rowIndex: i,
    });
  });
  return out;
}

export type CandidateState = 'new' | 'in-library' | 'duplicate-in-sheet';

export function classifyCandidates(
  candidates: ImportCandidate[],
  library: TitleItem[],
): { candidate: ImportCandidate; state: CandidateState }[] {
  const libKeys = new Set(library.map((i) => normalizeTitle(i.title)));
  const seen = new Set<string>();
  return candidates.map((candidate) => {
    const key = normalizeTitle(candidate.title);
    let state: CandidateState = 'new';
    if (seen.has(key)) state = 'duplicate-in-sheet';
    else if (libKeys.has(key)) state = 'in-library';
    seen.add(key);
    return { candidate, state };
  });
}

export function findDuplicate(
  library: TitleItem[],
  title: string,
  format: Format,
  year?: number,
  excludeId?: string,
): TitleItem | undefined {
  const key = normalizeTitle(title);
  return library.find(
    (i) => i.id !== excludeId && normalizeTitle(i.title) === key && i.format === format &&
      (year === undefined || i.year === undefined || i.year === year),
  );
}

// ---------- Watch-next picker ----------
export interface PickerFilters {
  format: Format | 'Any';
  genre: string; // 'Any' or a genre
  maxMinutes: number | null; // time available
  minRating: number;
  includeInProgress: boolean;
}

export function runtimeMinutes(runtime: string): number | null {
  if (!runtime) return null;
  const s = runtime.toLowerCase();
  const h = s.match(/(\d+(?:\.\d+)?)\s*h/);
  const m = s.match(/(\d+)\s*(?:m|min)/);
  if (h || m) return Math.round((h ? parseFloat(h[1]) * 60 : 0) + (m ? parseInt(m[1], 10) : 0));
  const pages = s.match(/(\d+)\s*pages?/);
  if (pages) return Math.round(parseInt(pages[1], 10) * 1.5); // rough reading time
  return null;
}

export function pickerPool(library: TitleItem[], f: PickerFilters, excludeIds: Set<string>): TitleItem[] {
  return library.filter((i) => {
    if (excludeIds.has(i.id)) return false;
    if (!isOnList(i) && !(f.includeInProgress && isInProgress(i))) return false;
    if (f.format !== 'Any' && i.format !== f.format) return false;
    if (f.genre !== 'Any' && !i.genres.some((g) => g.toLowerCase() === f.genre.toLowerCase())) return false;
    if (f.minRating > 0 && (i.communityRating ?? 0) < f.minRating) return false;
    if (f.maxMinutes !== null) {
      const mins = runtimeMinutes(i.runtime);
      if (mins !== null && mins > f.maxMinutes) return false;
    }
    return true;
  });
}

export function pickWeight(item: TitleItem, now: number): number {
  let w = 1;
  if (item.favourite) w += 0.8;
  if (item.communityRating) w += Math.max(0, item.communityRating - 6) * 0.25;
  const waitingDays = (now - new Date(item.dateAdded).getTime()) / 86400000;
  if (Number.isFinite(waitingDays) && waitingDays > 0) w += Math.min(1, waitingDays / 90);
  return w;
}

export function weightedPick(pool: TitleItem[], rand: () => number, now: number): TitleItem | null {
  if (pool.length === 0) return null;
  const weights = pool.map((i) => pickWeight(i, now));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rand() * total;
  for (let i = 0; i < pool.length; i++) {
    r -= weights[i];
    if (r <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

export function whyThisOne(item: TitleItem, pool: TitleItem[]): string {
  if (item.favourite) return 'You favourited this one.';
  const rated = pool.filter((i) => i.communityRating);
  if (item.communityRating && rated.length > 1 &&
      item.communityRating >= Math.max(...rated.map((i) => i.communityRating ?? 0)))
    return `Highest community rating on your list (★ ${item.communityRating.toFixed(1)}).`;
  const oldest = [...pool].sort((a, b) => a.dateAdded.localeCompare(b.dateAdded))[0];
  if (oldest && oldest.id === item.id && pool.length > 1) return 'This has been waiting on your list the longest.';
  if (item.genres.length >= 2) return `Matches your ${item.genres[0]} + ${item.genres[1]} mood.`;
  if (item.genres.length === 1) return `A ${item.genres[0]} pick from your list.`;
  return 'Straight from your list — no more scrolling.';
}

// ---------- Sorting / filtering ----------
export type SortKey = 'recent' | 'title-az' | 'title-za' | 'rating' | 'year-new' | 'year-old' | 'updated';

export function sortItems(items: TitleItem[], sort: SortKey): TitleItem[] {
  const arr = [...items];
  switch (sort) {
    case 'title-az': return arr.sort((a, b) => a.title.localeCompare(b.title));
    case 'title-za': return arr.sort((a, b) => b.title.localeCompare(a.title));
    case 'rating': return arr.sort((a, b) => (b.personalRating ?? b.communityRating ?? -1) - (a.personalRating ?? a.communityRating ?? -1));
    case 'year-new': return arr.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
    case 'year-old': return arr.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999));
    case 'updated': return arr.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    default: return arr.sort((a, b) => b.dateAdded.localeCompare(a.dateAdded));
  }
}

export function plural(n: number, singular: string, pluralForm?: string): string {
  return `${n} ${n === 1 ? singular : pluralForm ?? singular + 's'}`;
}

export function toCsv(items: TitleItem[]): string {
  const esc = (v: string | number | undefined) => {
    const s = v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = 'Title,Format,Status,Year,Rating,Community Rating,Genres,Platform,Creator,Runtime,Progress,Tags,Synopsis,Notes,Poster URL,Favourite,Date Added,Date Finished';
  const lines = items.map((i) => [
    i.title, i.format, i.status, i.year, i.personalRating, i.communityRating,
    i.genres.join(' | '), i.platform, i.creator, i.runtime, i.progress, i.tags.join(' | '),
    i.synopsis, i.notes, i.posterUrl, i.favourite ? 'Yes' : '', i.dateAdded.slice(0, 10),
    i.dateFinished?.slice(0, 10),
  ].map(esc).join(','));
  return [head, ...lines].join('\n');
}

export const TEMPLATE_CSV =
  'Name,Format,Status,Rating,Notes\n' +
  'Interstellar,Movie,To Watch,,Watch in IMAX if possible\n' +
  'Frieren,Anime,To Watch,9,Heard great things\n';

export function googleSheetsCsvUrl(link: string): string | null {
  const m = link.match(/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (!m) return null;
  const gid = link.match(/[#&?]gid=(\d+)/);
  return `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv${gid ? `&gid=${gid[1]}` : ''}`;
}
