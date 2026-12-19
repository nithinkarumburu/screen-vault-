// Auto-fill lookups against free, keyless public APIs. No keys, no accounts.
import type { Format, Match } from './logic';
import { normalizeTitle } from './logic';

async function fetchJson(url: string, headers?: Record<string, string>): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'ScreenVault/1.0 (personal entertainment library)', ...headers },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const stripHtml = (s: string) => (s ?? '').replace(/<[^>]+>/g, '').trim();
const yearOf = (s?: string) => {
  const m = (s ?? '').match(/(\d{4})/);
  return m ? parseInt(m[1], 10) : undefined;
};

async function searchTVMaze(q: string): Promise<Match[]> {
  const data = await fetchJson(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(q)}`);
  return (data ?? []).slice(0, 6).map((r: any) => {
    const s = r.show ?? {};
    const isAnime = (s.genres ?? []).some((g: string) => /anime/i.test(g)) || /anime/i.test(s.type ?? '');
    return {
      title: s.name ?? '',
      format: isAnime ? 'Anime' : 'Series',
      year: yearOf(s.premiered),
      genres: s.genres ?? [],
      synopsis: stripHtml(s.summary ?? ''),
      creator: '',
      runtime: s.averageRuntime ? `${s.averageRuntime} min episodes` : '',
      platform: s.network?.name ?? s.webChannel?.name ?? '',
      posterUrl: s.image?.original ?? s.image?.medium ?? '',
      communityRating: s.rating?.average ?? undefined,
      source: 'TVMaze',
      detailKey: `tvmaze:${s.id}`,
    } as Match;
  }).filter((m: Match) => m.title);
}

async function searchKitsu(q: string, kind: 'anime' | 'manga'): Promise<Match[]> {
  const data = await fetchJson(
    `https://kitsu.io/api/edge/${kind}?filter[text]=${encodeURIComponent(q)}&page[limit]=6`,
    { Accept: 'application/vnd.api+json' },
  );
  return (data?.data ?? []).map((r: any) => {
    const a = r.attributes ?? {};
    const count = kind === 'anime' ? a.episodeCount : a.chapterCount;
    return {
      title: a.titles?.en || a.titles?.en_jp || a.canonicalTitle || '',
      format: kind === 'anime' ? 'Anime' : 'Manga',
      year: yearOf(a.startDate),
      genres: [],
      synopsis: stripHtml(a.synopsis ?? a.description ?? ''),
      creator: '',
      runtime: count ? (kind === 'anime' ? `${count} episodes` : `${count} chapters`) : '',
      platform: '',
      posterUrl: a.posterImage?.large ?? a.posterImage?.medium ?? a.posterImage?.original ?? '',
      communityRating: a.averageRating ? Math.round(parseFloat(a.averageRating)) / 10 : undefined,
      source: 'Kitsu',
      detailKey: `kitsu-${kind}:${r.id}`,
    } as Match;
  }).filter((m: Match) => m.title);
}

async function searchOpenLibrary(q: string): Promise<Match[]> {
  const data = await fetchJson(
    `https://openlibrary.org/search.json?title=${encodeURIComponent(q)}&limit=6&fields=key,title,author_name,first_publish_year,cover_i,number_of_pages_median,subject,ratings_average`,
  );
  return (data?.docs ?? []).map((d: any) => ({
    title: d.title ?? '',
    format: 'Book' as Format,
    year: d.first_publish_year,
    genres: (d.subject ?? []).slice(0, 4),
    synopsis: '',
    creator: (d.author_name ?? []).join(', '),
    runtime: d.number_of_pages_median ? `${d.number_of_pages_median} pages` : '',
    platform: '',
    posterUrl: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : '',
    communityRating: d.ratings_average ? Math.round(d.ratings_average * 20) / 10 : undefined,
    source: 'Open Library',
    detailKey: `openlibrary:${d.key}`,
  } as Match)).filter((m: Match) => m.title);
}

async function searchCheapShark(q: string): Promise<Match[]> {
  const data = await fetchJson(`https://www.cheapshark.com/api/1.0/games?title=${encodeURIComponent(q)}&limit=6`);
  return (data ?? []).map((g: any) => ({
    title: g.external ?? '',
    format: 'Game' as Format,
    year: undefined,
    genres: [],
    synopsis: '',
    creator: '',
    runtime: '',
    platform: 'PC',
    posterUrl: g.thumb ?? '',
    communityRating: g.steamRatingPercent ? parseInt(g.steamRatingPercent, 10) / 10 : undefined,
    source: 'CheapShark',
    detailKey: `cheapshark:${g.gameID}`,
  } as Match)).filter((m: Match) => m.title);
}

// Wikipedia covers movies (and many games) with poster, year, synopsis.
async function searchWikipedia(q: string, want: Format | 'Any'): Promise<Match[]> {
  const data = await fetchJson(
    `https://en.wikipedia.org/w/api.php?action=query&format=json&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=8&prop=pageimages|extracts|description&piprop=thumbnail&pithumbsize=600&exintro=1&explaintext=1&exsentences=3`,
  );
  const pages = Object.values<any>(data?.query?.pages ?? {});
  const out: Match[] = [];
  for (const p of pages) {
    const desc = (p.description ?? '').toLowerCase();
    const extract = (p.extract ?? '').toLowerCase();
    let format: Format | null = null;
    if (/video game/.test(desc) || /video game/.test(extract.slice(0, 200))) format = 'Game';
    else if (/(film|movie)/.test(desc) || / is a .*film/.test(extract.slice(0, 200))) format = 'Movie';
    else if (/(television|tv series|web series)/.test(desc)) format = 'Series';
    else if (/anime/.test(desc)) format = 'Anime';
    else if (/manga/.test(desc)) format = 'Manga';
    else if (/(novel|book)/.test(desc)) format = 'Book';
    if (!format) continue;
    if (want !== 'Any' && format !== want) continue;
    const yearMatch = (p.extract ?? '').match(/\b(19|20)\d{2}\b/);
    out.push({
      title: p.title.replace(/\s*\((film|video game|TV series|novel|manga|anime).*\)$/i, ''),
      format,
      year: yearMatch ? parseInt(yearMatch[0], 10) : undefined,
      genres: [],
      synopsis: p.extract ?? '',
      creator: '',
      runtime: '',
      platform: '',
      posterUrl: p.thumbnail?.source ?? '',
      communityRating: undefined,
      source: 'Wikipedia',
      detailKey: `wikipedia:${p.title}`,
    });
  }
  return out.slice(0, 6);
}

export async function searchTitles(query: string, format: Format | 'Any'): Promise<Match[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const jobs: Promise<Match[]>[] = [];
  if (format === 'Any' || format === 'Series' || format === 'Anime') jobs.push(searchTVMaze(q));
  if (format === 'Any' || format === 'Anime') jobs.push(searchKitsu(q, 'anime'));
  if (format === 'Any' || format === 'Manga') jobs.push(searchKitsu(q, 'manga'));
  if (format === 'Any' || format === 'Book') jobs.push(searchOpenLibrary(q));
  if (format === 'Any' || format === 'Game') jobs.push(searchCheapShark(q));
  if (format === 'Any' || format === 'Movie' || format === 'Game' || format === 'Series')
    jobs.push(searchWikipedia(q, format));
  const settled = await Promise.allSettled(jobs);
  const all: Match[] = [];
  for (const s of settled) if (s.status === 'fulfilled') all.push(...s.value);
  if (all.length === 0 && settled.every((s) => s.status === 'rejected'))
    throw new Error('offline');
  // Dedupe by normalised title + format, preferring the richer record.
  const byKey = new Map<string, Match>();
  for (const m of all) {
    if (format !== 'Any' && m.format !== format) continue;
    const key = `${normalizeTitle(m.title)}|${m.format}`;
    const prev = byKey.get(key);
    const score = (x: Match) =>
      (x.posterUrl ? 2 : 0) + (x.synopsis ? 2 : 0) + (x.year ? 1 : 0) +
      (x.genres.length ? 1 : 0) + (x.communityRating ? 1 : 0) + (x.creator ? 1 : 0);
    if (!prev) byKey.set(key, m);
    else {
      const [rich, poor] = score(m) >= score(prev) ? [m, prev] : [prev, m];
      byKey.set(key, {
        ...poor, ...rich,
        genres: rich.genres.length ? rich.genres : poor.genres,
        synopsis: rich.synopsis || poor.synopsis,
        creator: rich.creator || poor.creator,
        runtime: rich.runtime || poor.runtime,
        platform: rich.platform || poor.platform,
        posterUrl: rich.posterUrl || poor.posterUrl,
        communityRating: rich.communityRating ?? poor.communityRating,
        year: rich.year ?? poor.year,
      });
    }
  }
  const nq = normalizeTitle(q);
  return [...byKey.values()].sort((a, b) => {
    const ea = normalizeTitle(a.title) === nq ? 0 : normalizeTitle(a.title).startsWith(nq) ? 1 : 2;
    const eb = normalizeTitle(b.title) === nq ? 0 : normalizeTitle(b.title).startsWith(nq) ? 1 : 2;
    return ea - eb;
  }).slice(0, 12);
}

// Fill in extra detail for a chosen match (synopsis/creator/runtime) where the
// search result was thin. Best-effort: returns the match unchanged on failure.
export async function enrichMatch(match: Match): Promise<Match> {
  try {
    const key = match.detailKey ?? '';
    if (key.startsWith('openlibrary:')) {
      const workKey = key.slice('openlibrary:'.length);
      const d = await fetchJson(`https://openlibrary.org${workKey}.json`);
      const desc = typeof d?.description === 'string' ? d.description : d?.description?.value;
      return { ...match, synopsis: match.synopsis || stripHtml(desc ?? '') };
    }
    if (key.startsWith('tvmaze:')) {
      const id = key.slice('tvmaze:'.length);
      const [show, episodes] = await Promise.allSettled([
        fetchJson(`https://api.tvmaze.com/shows/${id}?embed=cast`),
        fetchJson(`https://api.tvmaze.com/shows/${id}/episodes`),
      ]);
      let out = { ...match };
      if (episodes.status === 'fulfilled' && Array.isArray(episodes.value) && episodes.value.length) {
        const seasons = Math.max(...episodes.value.map((e: any) => e.season ?? 1));
        out.runtime = `${seasons} season${seasons === 1 ? '' : 's'} · ${episodes.value.length} episodes`;
      }
      if (show.status === 'fulfilled') {
        const cast = show.value?._embedded?.cast ?? [];
        if (cast.length) out.creator = `Starring ${cast.slice(0, 3).map((c: any) => c.person?.name).filter(Boolean).join(', ')}`;
      }
      return out;
    }
    if (key.startsWith('wikipedia:') && (!match.synopsis || !match.posterUrl)) {
      const title = key.slice('wikipedia:'.length);
      const d = await fetchJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`);
      return {
        ...match,
        synopsis: match.synopsis || d?.extract || '',
        posterUrl: match.posterUrl || d?.thumbnail?.source || '',
        year: match.year ?? yearOf(d?.extract),
      };
    }
  } catch {
    // keep the match as-is
  }
  return match;
}
