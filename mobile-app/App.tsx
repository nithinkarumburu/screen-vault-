import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, AppState, FlatList, Image, KeyboardAvoidingView, Modal, Platform,
  Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View,
} from 'react-native';
import type { Session } from '@supabase/supabase-js';
import { StatusBar } from 'expo-status-bar';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as XLSX from 'xlsx';
import {
  FORMATS, Format, ImportCandidate, Match, SortKey, Status, TEMPLATE_CSV, TitleItem,
  classifyCandidates, defaultStatus, findDuplicate, googleSheetsCsvUrl, inProgressStatus,
  isInProgress, isOnList, mapStatus, normalizeTitle, parseDelimited, pickerPool, plural,
  rowsToCandidates, sortItems, statusesForFormat, toCsv, uid, weightedPick, whyThisOne,
} from './src/logic';
import { enrichMatch, searchTitles } from './src/api';
import { supabase } from './src/supabase';
import { LibraryRow, Tombstone, itemToRow, mergeLibraries } from './src/sync';

const C = {
  bg: '#0B0A08', panel: '#171410', panel2: '#1F1A13', border: '#3A2E1E',
  gold: '#D9A441', goldBright: '#F0C46B', cream: '#F5EBD9', taupe: '#C4B295',
  muted: '#9A8767', danger: '#E0654F', ok: '#8FC97A',
};
const SERIF = Platform.select({ ios: 'Georgia', android: 'serif', default: 'serif' });
const LIB_KEY = 'screen-vault-library-v1';
const CACHE_KEY = 'screen-vault-lookup-cache-v1';
const TOMB_KEY = 'screen-vault-tombstones-v1';
const LAST_SYNC_KEY = 'screen-vault-last-sync-v1';
const FORMAT_ICON: Record<Format, string> = {
  Movie: '🎬', Series: '📺', Anime: '✨', Book: '📖', Manga: '📚', Game: '🎮',
};
const CATEGORIES = ['Library', 'Favourites', 'Movies', 'Series', 'Anime', 'Books', 'Manga', 'Games'] as const;
type Category = typeof CATEGORIES[number];
const CAT_FORMAT: Partial<Record<Category, Format>> = {
  Movies: 'Movie', Series: 'Series', Anime: 'Anime', Books: 'Book', Manga: 'Manga', Games: 'Game',
};
const SORTS: { key: SortKey; label: string }[] = [
  { key: 'recent', label: 'Recently added' }, { key: 'title-az', label: 'Title A–Z' },
  { key: 'title-za', label: 'Title Z–A' }, { key: 'rating', label: 'Highest rated' },
  { key: 'year-new', label: 'Newest year' }, { key: 'year-old', label: 'Oldest year' },
  { key: 'updated', label: 'Recently updated' },
];

function seedLibrary(): TitleItem[] {
  const now = new Date().toISOString();
  const base = {
    genres: [] as string[], platform: '', synopsis: '', notes: 'Demo item — replace or delete it.',
    creator: '', runtime: '', progress: '', tags: [] as string[], posterUrl: '', source: '',
    favourite: false, demo: true, dateAdded: now, updatedAt: now,
  };
  return [
    { ...base, id: uid(), title: 'The Terminal List', format: 'Series' as Format, status: 'To Watch' as Status, year: 2022, genres: ['Action', 'Thriller'], platform: 'Prime Video', synopsis: 'A former Navy SEAL uncovers a conspiracy after his platoon is ambushed.' },
    { ...base, id: uid(), title: 'I Parry Everything', format: 'Anime' as Format, status: 'To Watch' as Status, year: 2024, genres: ['Action', 'Fantasy'] },
    { ...base, id: uid(), title: 'Person of Interest', format: 'Series' as Format, status: 'Watching' as Status, year: 2011, personalRating: 8.0, genres: ['Crime', 'Drama', 'Sci-Fi'] },
    { ...base, id: uid(), title: "The Sorcerer's Apprentice", format: 'Movie' as Format, status: 'Completed' as Status, year: 2010, personalRating: 7.5, genres: ['Fantasy', 'Adventure'], dateFinished: now },
  ];
}

function hashHue(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}

function Poster({ item, size }: { item: { title: string; format: Format; posterUrl: string }; size: 'card' | 'large' | 'thumb' }) {
  const [failed, setFailed] = useState(false);
  const dims = size === 'large' ? styles.posterLarge : size === 'thumb' ? styles.posterThumb : styles.posterCard;
  if (item.posterUrl && !failed) {
    return <Image source={{ uri: item.posterUrl }} style={[styles.poster, dims]} resizeMode="cover"
      onError={() => setFailed(true)} accessibilityLabel={`Poster for ${item.title}`} />;
  }
  const hue = 32 + (hashHue(item.title) % 40) - 20;
  return (
    <View style={[styles.poster, dims, styles.posterFallback, { backgroundColor: `hsl(${hue}, 38%, 16%)` }]}>
      <Text style={styles.posterIcon}>{FORMAT_ICON[item.format]}</Text>
      {size !== 'thumb' && <Text style={styles.posterTitle} numberOfLines={3}>{item.title}</Text>}
      {size !== 'thumb' && <Text style={styles.posterMark}>SCREEN VAULT</Text>}
    </View>
  );
}

function Chip({ label, active, onPress }: { label: string; active?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: !!active }}
      style={[styles.chip, active && styles.chipActive]}>
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </Pressable>
  );
}

function LabelledChips({ label, options, value, onChange }: {
  label: string; options: string[]; value: string; onChange: (v: string) => void;
}) {
  return (
    <View style={styles.filterBlock}>
      <Text style={styles.filterLabel}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
        {options.map((o) => <Chip key={o} label={o} active={value === o} onPress={() => onChange(o)} />)}
      </ScrollView>
    </View>
  );
}

interface Toast { msg: string; undo?: () => void }

export default function App() {
  const [library, setLibrary] = useState<TitleItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [category, setCategory] = useState<Category>('Library');
  const [search, setSearch] = useState('');
  const [fStatus, setFStatus] = useState('All');
  const [fGenre, setFGenre] = useState('All');
  const [fPlatform, setFPlatform] = useState('All');
  const [sort, setSort] = useState<SortKey>('recent');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [formItem, setFormItem] = useState<TitleItem | null | 'new'>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [syncStatus, setSyncStatus] = useState('Sign in to sync across devices');
  const libraryRef = useRef<TitleItem[]>([]);
  const prevLibraryRef = useRef<TitleItem[] | null>(null);
  const tombstonesRef = useRef<Tombstone[]>([]);
  const sessionRef = useRef<Session | null>(null);
  const syncingRef = useRef(false);
  const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  libraryRef.current = library;
  sessionRef.current = session;

  const showToast = useCallback((msg: string, undo?: () => void) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ msg, undo });
    toastTimer.current = setTimeout(() => setToast(null), 6000);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(LIB_KEY);
        setLibrary(raw ? (JSON.parse(raw) as TitleItem[]) : seedLibrary());
        const tombRaw = await AsyncStorage.getItem(TOMB_KEY);
        if (tombRaw) tombstonesRef.current = JSON.parse(tombRaw) as Tombstone[];
      } catch {
        setLibrary(seedLibrary());
      }
      setLoaded(true);
    })();
  }, []);

  useEffect(() => {
    if (loaded) AsyncStorage.setItem(LIB_KEY, JSON.stringify(library)).catch(() => {});
  }, [library, loaded]);

  const persistTombstones = useCallback(() => {
    AsyncStorage.setItem(TOMB_KEY, JSON.stringify(tombstonesRef.current)).catch(() => {});
  }, []);

  // Track deletes from every path (delete, demo removal, replace,
  // import undo) so they can propagate as tombstones when signed in.
  useEffect(() => {
    if (!loaded) return;
    const prev = prevLibraryRef.current;
    prevLibraryRef.current = library;
    if (!prev) return;
    const nowIds = new Set(library.map((i) => i.id));
    const prevIds = new Set(prev.map((i) => i.id));
    let changed = false;
    for (const item of prev) {
      if (!nowIds.has(item.id) && !item.demo &&
          !tombstonesRef.current.some((t) => t.item.id === item.id)) {
        tombstonesRef.current = [...tombstonesRef.current,
          { item, deletedAt: new Date().toISOString() }];
        changed = true;
      }
    }
    for (const item of library) {
      if (!prevIds.has(item.id) &&
          tombstonesRef.current.some((t) => t.item.id === item.id)) {
        tombstonesRef.current = tombstonesRef.current.filter((t) => t.item.id !== item.id);
        changed = true;
      }
    }
    if (changed) persistTombstones();
  }, [library, loaded, persistTombstones]);

  const runSync = useCallback(async (announce = false) => {
    const user = sessionRef.current?.user;
    if (!user || syncingRef.current) return;
    syncingRef.current = true;
    setSyncStatus('Syncing…');
    try {
      const { data, error } = await supabase
        .from('library_items')
        .select('*')
        .eq('user_id', user.id);
      if (error) throw error;
      const merged = mergeLibraries(
        libraryRef.current, (data ?? []) as LibraryRow[], tombstonesRef.current);
      tombstonesRef.current = merged.tombstones;
      persistTombstones();
      if (JSON.stringify(merged.library) !== JSON.stringify(libraryRef.current)) {
        prevLibraryRef.current = merged.library;
        setLibrary(merged.library);
      }
      // Push: every non-demo local title (first-login import included)
      // plus pending delete tombstones. Upserts are idempotent.
      const rows = [
        ...merged.library.filter((i) => !i.demo).map((i) => itemToRow(i, user.id)),
        ...merged.tombstones.map((t) => itemToRow(t.item, user.id, t.deletedAt)),
      ];
      if (rows.length > 0) {
        const { error: pushError } = await supabase
          .from('library_items')
          .upsert(rows, { onConflict: 'user_id,client_id' });
        if (pushError) throw pushError;
      }
      // Tombstones are now stored server-side; drop the local copies.
      if (tombstonesRef.current.length > 0) {
        tombstonesRef.current = [];
        persistTombstones();
      }
      const when = new Date();
      await AsyncStorage.setItem(LAST_SYNC_KEY, when.toISOString()).catch(() => {});
      setSyncStatus(`Synced ${when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`);
      if (announce) {
        const n = merged.library.filter((i) => !i.demo).length;
        showToast(`Signed in — ${plural(n, 'title')} synced to your account.`);
      }
    } catch {
      // Offline or schema not set up yet: local library stays
      // authoritative and the next trigger retries.
      setSyncStatus('Not synced — will retry when you are back online');
    } finally {
      syncingRef.current = false;
    }
  }, [persistTombstones, showToast]);

  const scheduleSync = useCallback(() => {
    if (!sessionRef.current) return;
    if (syncTimer.current) clearTimeout(syncTimer.current);
    syncTimer.current = setTimeout(() => { runSync(); }, 1500);
  }, [runSync]);

  // Debounced push after local edits while signed in.
  useEffect(() => {
    if (loaded && session) scheduleSync();
  }, [library, loaded, session, scheduleSync]);

  // Session restore + auth changes.
  useEffect(() => {
    supabase.auth.getSession()
      .then(({ data }) => setSession(data.session))
      .catch(() => {});
    const { data: sub } = supabase.auth.onAuthStateChange((event, next) => {
      setSession(next);
      if (event === 'SIGNED_IN' && next) {
        // Let state settle, then import/merge this device's library.
        setTimeout(() => runSync(true), 300);
      }
      if (event === 'SIGNED_OUT') setSyncStatus('Sign in to sync across devices');
    });
    return () => sub.subscription.unsubscribe();
  }, [runSync]);

  // Foreground: refresh the session and retry sync (covers reconnect).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        supabase.auth.startAutoRefresh();
        if (sessionRef.current) runSync();
      } else {
        supabase.auth.stopAutoRefresh();
      }
    });
    return () => sub.remove();
  }, [runSync]);

  const updateItem = useCallback((id: string, patch: Partial<TitleItem>) => {
    setLibrary((lib) => lib.map((i) => (i.id === id ? { ...i, ...patch, updatedAt: new Date().toISOString() } : i)));
  }, []);

  const deleteItem = useCallback((item: TitleItem) => {
    setLibrary((lib) => lib.filter((i) => i.id !== item.id));
    setDetailsId(null);
    showToast(`Deleted “${item.title}”.`, () =>
      setLibrary((lib) => (lib.some((i) => i.id === item.id) ? lib
        : [{ ...item, updatedAt: new Date().toISOString() }, ...lib])));
  }, [showToast]);

  const genres = useMemo(
    () => ['All', ...Array.from(new Set(library.flatMap((i) => i.genres))).sort()], [library]);
  const platforms = useMemo(
    () => ['All', ...Array.from(new Set(library.map((i) => i.platform).filter(Boolean))).sort()], [library]);
  const statuses = useMemo(
    () => ['All', ...Array.from(new Set(library.map((i) => i.status)))], [library]);

  const visible = useMemo(() => {
    const q = normalizeTitle(search);
    const fmt = CAT_FORMAT[category];
    const filtered = library.filter((i) => {
      if (category === 'Favourites' && !i.favourite) return false;
      if (fmt && i.format !== fmt) return false;
      if (fStatus !== 'All' && i.status !== fStatus) return false;
      if (fGenre !== 'All' && !i.genres.includes(fGenre)) return false;
      if (fPlatform !== 'All' && i.platform !== fPlatform) return false;
      if (q) {
        const hay = normalizeTitle([i.title, i.creator, i.platform, i.notes, ...i.genres, ...i.tags].join(' '));
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return sortItems(filtered, sort);
  }, [library, category, search, fStatus, fGenre, fPlatform, sort]);

  const stats = useMemo(() => ({
    total: library.length,
    completed: library.filter((i) => i.status === 'Completed').length,
    inProgress: library.filter(isInProgress).length,
    onList: library.filter(isOnList).length,
  }), [library]);

  const hasDemo = library.some((i) => i.demo);
  const details = library.find((i) => i.id === detailsId) ?? null;
  const filtersActive = search !== '' || fStatus !== 'All' || fGenre !== 'All' || fPlatform !== 'All' || category !== 'Library';
  const clearFilters = () => {
    setSearch(''); setFStatus('All'); setFGenre('All'); setFPlatform('All'); setCategory('Library');
  };

  const renderCard = ({ item }: { item: TitleItem }) => {
    const list = viewMode === 'list';
    return (
      <Pressable style={[styles.card, list && styles.cardList]} onPress={() => setDetailsId(item.id)}
        accessibilityRole="button" accessibilityLabel={`${item.title}, ${item.format}, ${item.status}. View details`}>
        <Poster item={item} size="card" />
        <View style={styles.cardBody}>
          <View style={styles.cardTopRow}>
            <Text style={styles.statusPill}>{item.status}</Text>
            <Pressable hitSlop={10} accessibilityRole="button"
              accessibilityLabel={item.favourite ? `Remove ${item.title} from favourites` : `Add ${item.title} to favourites`}
              onPress={() => updateItem(item.id, { favourite: !item.favourite })}>
              <Text style={[styles.heart, item.favourite && styles.heartOn]}>{item.favourite ? '♥' : '♡'}</Text>
            </Pressable>
          </View>
          <Text style={styles.cardMeta}>{item.format}{item.year ? ` · ${item.year}` : ''}{item.demo ? ' · Demo' : ''}</Text>
          <Text style={styles.cardTitle} numberOfLines={2}>{item.title}</Text>
          <Text style={styles.cardSub} numberOfLines={1}>
            {[...item.genres, item.platform].filter(Boolean).join(' · ') || 'No genres yet'}
          </Text>
          <Text style={styles.cardRating}>
            {item.personalRating !== undefined ? `★ ${item.personalRating.toFixed(1)} yours` : 'Not rated'}
            {item.communityRating !== undefined ? `  ·  ★ ${item.communityRating.toFixed(1)} community` : ''}
          </Text>
          {!!item.progress && <Text style={styles.cardSub} numberOfLines={1}>{item.progress}</Text>}
        </View>
      </Pressable>
    );
  };

  if (!loaded) {
    return (
      <View style={[styles.screen, styles.center]}>
        <StatusBar style="light" />
        <ActivityIndicator color={C.gold} size="large" />
        <Text style={styles.mutedText}>Opening your vault…</Text>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />
      <FlatList
        key={viewMode}
        data={visible}
        keyExtractor={(i) => i.id}
        numColumns={viewMode === 'grid' ? 2 : 1}
        columnWrapperStyle={viewMode === 'grid' ? styles.gridRow : undefined}
        contentContainerStyle={styles.listContent}
        renderItem={renderCard}
        ListHeaderComponent={
          <View>
            <View style={styles.header}>
              <Text style={styles.logo}>🎬 SCREEN VAULT</Text>
              <Text style={styles.logoSub}>YOUR STORY COLLECTION</Text>
            </View>
            <Text style={styles.eyebrow}>YOUR PERSONAL ARCHIVE</Text>
            <Text style={styles.hero}>Every story.{'\n'}One collection.</Text>
            <Text style={styles.heroSub}>Movies, series, anime, books, manga and games — collected in one place.</Text>

            <View style={styles.statsRow}>
              {([
                [stats.total, 'TOTAL TITLES', 'In your collection'],
                [stats.completed, 'COMPLETED', 'Stories finished'],
                [stats.inProgress, 'IN PROGRESS', 'Currently exploring'],
                [stats.onList, 'ON YOUR LIST', 'Waiting for you'],
              ] as [number, string, string][]).map(([n, label, sub]) => (
                <View key={label} style={styles.statCard}>
                  <Text style={styles.statNum}>{n}</Text>
                  <Text style={styles.statLabel}>{label}</Text>
                  <Text style={styles.statSub}>{sub}</Text>
                </View>
              ))}
            </View>

            <View style={styles.actionRow}>
              <Pressable style={[styles.btn, styles.btnGold]} onPress={() => setFormItem('new')} accessibilityRole="button">
                <Text style={styles.btnGoldText}>+ Add title</Text>
              </Pressable>
              <Pressable style={styles.btn} onPress={() => setPickerOpen(true)} accessibilityRole="button">
                <Text style={styles.btnText}>🎲 Watch next</Text>
              </Pressable>
              <Pressable style={styles.btn} onPress={() => setImportOpen(true)} accessibilityRole="button">
                <Text style={styles.btnText}>⇪ Import names</Text>
              </Pressable>
              <Pressable style={styles.btn} onPress={() => setAccountOpen(true)} accessibilityRole="button"
                accessibilityLabel={session ? `Account, signed in as ${session.user.email ?? ''}` : 'Sign in to sync'}>
                <Text style={styles.btnText}>{session ? '👤 Account' : '👤 Sign in to sync'}</Text>
              </Pressable>
            </View>
            <Text style={styles.syncLine} accessibilityLiveRegion="polite">
              {session ? `${session.user.email ?? 'Signed in'} · ${syncStatus}` : syncStatus}
            </Text>
            {hasDemo && (
              <Pressable style={styles.demoBar} accessibilityRole="button"
                onPress={() => {
                  const demos = library.filter((i) => i.demo);
                  setLibrary((lib) => lib.filter((i) => !i.demo));
                  showToast(`Removed ${plural(demos.length, 'demo title')}.`, () =>
                    setLibrary((lib) => [...demos, ...lib]));
                }}>
                <Text style={styles.demoText}>Demo titles are in your library — tap to remove them all.</Text>
              </Pressable>
            )}

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
              {CATEGORIES.map((cat) => (
                <Chip key={cat} label={cat === 'Library' ? `My Library ${library.length}` : cat}
                  active={category === cat} onPress={() => setCategory(cat)} />
              ))}
            </ScrollView>

            <Text style={styles.filterLabel}>Search</Text>
            <View style={styles.searchRow}>
              <TextInput style={styles.searchInput} value={search} onChangeText={setSearch}
                placeholder="Search titles, genres, notes…" placeholderTextColor={C.muted}
                accessibilityLabel="Search your library" returnKeyType="search" />
              {!!search && (
                <Pressable style={styles.clearBtn} onPress={() => setSearch('')} accessibilityRole="button" accessibilityLabel="Clear search">
                  <Text style={styles.btnText}>×</Text>
                </Pressable>
              )}
            </View>

            <LabelledChips label="Status" options={statuses} value={fStatus} onChange={setFStatus} />
            <LabelledChips label="Genre" options={genres} value={fGenre} onChange={setFGenre} />
            <LabelledChips label="Platform" options={platforms} value={fPlatform} onChange={setFPlatform} />
            <LabelledChips label="Sort by" options={SORTS.map((s) => s.label)}
              value={SORTS.find((s) => s.key === sort)?.label ?? 'Recently added'}
              onChange={(label) => setSort(SORTS.find((s) => s.label === label)?.key ?? 'recent')} />

            <View style={styles.countRow}>
              <Text style={styles.countText}>{plural(visible.length, 'title')} in view</Text>
              <Pressable style={styles.smallBtn} accessibilityRole="button"
                accessibilityLabel={viewMode === 'grid' ? 'Switch to list view' : 'Switch to grid view'}
                onPress={() => setViewMode(viewMode === 'grid' ? 'list' : 'grid')}>
                <Text style={styles.btnText}>{viewMode === 'grid' ? '☰ List' : '▦ Grid'}</Text>
              </Pressable>
            </View>
          </View>
        }
        ListEmptyComponent={
          library.length === 0 ? (
            <View style={styles.empty}>
              <Text style={styles.emptyIcon}>🎬</Text>
              <Text style={styles.emptyTitle}>Your vault is empty</Text>
              <Text style={styles.mutedText}>Add your first title to start building your collection.</Text>
              <Pressable style={[styles.btn, styles.btnGold]} onPress={() => setFormItem('new')} accessibilityRole="button">
                <Text style={styles.btnGoldText}>+ Add your first title</Text>
              </Pressable>
              <Pressable style={styles.btn} onPress={() => setImportOpen(true)} accessibilityRole="button">
                <Text style={styles.btnText}>Import names from a sheet</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.empty}>
              <Text style={styles.emptyIcon}>🔍</Text>
              <Text style={styles.emptyTitle}>No titles match</Text>
              <Text style={styles.mutedText}>Nothing in your library matches that search and those filters.</Text>
              {filtersActive && (
                <Pressable style={[styles.btn, styles.btnGold]} onPress={clearFilters} accessibilityRole="button">
                  <Text style={styles.btnGoldText}>Clear search and filters</Text>
                </Pressable>
              )}
            </View>
          )
        }
        ListFooterComponent={
          <Text style={styles.footer}>
            SCREEN VAULT ✦ YOUR PERSONAL ARCHIVE{'\n'}
            Your library is saved on this device{session ? ' and synced to your account' : ''}. Export a backup from Import names to keep a copy.
          </Text>
        }
      />

      {details && (
        <DetailsModal item={details} onClose={() => setDetailsId(null)}
          onEdit={() => { setFormItem(details); setDetailsId(null); }}
          onDelete={() => Alert.alert('Delete title?', `Delete “${details.title}” from your vault?`, [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Delete', style: 'destructive', onPress: () => deleteItem(details) },
          ])}
          onUpdate={(patch) => updateItem(details.id, patch)} showToast={showToast} />
      )}
      {formItem !== null && (
        <FormModal initial={formItem === 'new' ? null : formItem} library={library}
          onClose={() => setFormItem(null)}
          onSave={(item) => {
            setLibrary((lib) => {
              const exists = lib.some((i) => i.id === item.id);
              return exists ? lib.map((i) => (i.id === item.id ? item : i)) : [item, ...lib];
            });
            setFormItem(null);
            showToast(`Saved “${item.title}”.`);
          }} />
      )}
      {importOpen && (
        <ImportModal library={library} onClose={() => setImportOpen(false)} showToast={showToast}
          onImport={(items) => setLibrary((lib) => [...items, ...lib])}
          onReplaceLibrary={(items) => setLibrary(items)}
          onUpdateItem={updateItem} />
      )}
      {accountOpen && (
        <AccountModal session={session} syncStatus={syncStatus}
          onClose={() => setAccountOpen(false)} showToast={showToast}
          onSyncNow={() => runSync(true)} />
      )}
      {pickerOpen && (
        <PickerModal library={library} onClose={() => setPickerOpen(false)}
          onDetails={(id) => { setPickerOpen(false); setDetailsId(id); }}
          onStart={(item) => {
            const prev = { status: item.status, dateStarted: item.dateStarted };
            updateItem(item.id, { status: inProgressStatus(item.format), dateStarted: new Date().toISOString() });
            showToast(`Started “${item.title}”. Enjoy!`, () => updateItem(item.id, prev));
          }} />
      )}

      {toast && (
        <View style={styles.toast} accessibilityLiveRegion="polite">
          <Text style={styles.toastText}>{toast.msg}</Text>
          {toast.undo && (
            <Pressable hitSlop={8} accessibilityRole="button" accessibilityLabel="Undo"
              onPress={() => { toast.undo?.(); setToast(null); }}>
              <Text style={styles.toastUndo}>Undo</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

// ---------------- Match picker (shared by form + refresh) ----------------
const lookupCache = new Map<string, Match[]>();

async function cachedSearch(query: string, format: Format | 'Any'): Promise<Match[]> {
  const key = `${normalizeTitle(query)}|${format}`;
  const hit = lookupCache.get(key);
  if (hit) return hit;
  try {
    const raw = await AsyncStorage.getItem(CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, Match[]>;
      if (parsed[key]) { lookupCache.set(key, parsed[key]); return parsed[key]; }
    }
  } catch { /* cache is best-effort */ }
  const results = await searchTitles(query, format);
  lookupCache.set(key, results);
  try {
    const raw = await AsyncStorage.getItem(CACHE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, Match[]>) : {};
    parsed[key] = results;
    const keys = Object.keys(parsed);
    if (keys.length > 40) delete parsed[keys[0]];
    await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(parsed));
  } catch { /* ignore */ }
  return results;
}

function MatchList({ matches, onPick }: { matches: Match[]; onPick: (m: Match) => void }) {
  return (
    <View>
      {matches.map((m, idx) => (
        <Pressable key={`${m.source}-${m.title}-${idx}`} style={styles.matchRow} onPress={() => onPick(m)}
          accessibilityRole="button" accessibilityLabel={`Use ${m.title}, ${m.format}${m.year ? `, ${m.year}` : ''}, from ${m.source}`}>
          <Poster item={m} size="thumb" />
          <View style={styles.matchBody}>
            <Text style={styles.matchTitle} numberOfLines={1}>{m.title}</Text>
            <Text style={styles.cardSub} numberOfLines={1}>
              {m.format}{m.year ? ` · ${m.year}` : ''}{m.creator ? ` · ${m.creator}` : ''}{m.runtime ? ` · ${m.runtime}` : ''}
            </Text>
            <Text style={styles.cardSub} numberOfLines={2}>{m.synopsis || m.genres.join(' · ')}</Text>
            <Text style={styles.cardRating}>
              {m.communityRating !== undefined ? `★ ${m.communityRating.toFixed(1)}  ·  ` : ''}Info from {m.source}
            </Text>
          </View>
        </Pressable>
      ))}
    </View>
  );
}

// ---------------- Details ----------------
function DetailsModal({ item, onClose, onEdit, onDelete, onUpdate, showToast }: {
  item: TitleItem; onClose: () => void; onEdit: () => void; onDelete: () => void;
  onUpdate: (patch: Partial<TitleItem>) => void; showToast: (m: string, u?: () => void) => void;
}) {
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');

  const refresh = async () => {
    setSearching(true); setError(''); setMatches(null);
    try {
      const found = await cachedSearch(item.title, item.format);
      setMatches(found);
      if (found.length === 0) setError('No matches found online. Your saved info is unchanged.');
    } catch {
      setError('Could not reach the info sources. Check your connection and try again.');
    }
    setSearching(false);
  };

  const applyMatch = async (m: Match) => {
    const full = await enrichMatch(m);
    const changes: string[] = [];
    const patch: Partial<TitleItem> = {};
    const set = <K extends keyof TitleItem>(k: K, v: TitleItem[K], label: string) => {
      if (v !== undefined && v !== '' && JSON.stringify(item[k]) !== JSON.stringify(v)) {
        patch[k] = v; changes.push(`${label}: ${Array.isArray(v) ? v.join(', ') : String(v)}`);
      }
    };
    set('year', full.year, 'Year');
    set('genres', full.genres.length ? full.genres : item.genres, 'Genres');
    set('synopsis', full.synopsis, 'Synopsis');
    set('creator', full.creator, 'Creator');
    set('runtime', full.runtime, 'Length');
    set('posterUrl', full.posterUrl, 'Poster');
    set('communityRating', full.communityRating, 'Community rating');
    if (!item.platform && full.platform) set('platform', full.platform, 'Platform');
    patch.source = full.source;
    if (changes.length === 0) { showToast('Already up to date — nothing to change.'); setMatches(null); return; }
    Alert.alert('Refresh info?', `These fields will update. Your status, rating, notes and progress stay as they are.\n\n${changes.join('\n')}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Update', onPress: () => { onUpdate(patch); setMatches(null); showToast(`Updated “${item.title}”.`); } },
    ]);
  };

  const rows: [string, string][] = [
    ['Format', item.format], ['Status', item.status],
    ['Year', item.year ? String(item.year) : '—'],
    ['Your rating', item.personalRating !== undefined ? `★ ${item.personalRating.toFixed(1)} / 10` : 'Not rated'],
    ['Community rating', item.communityRating !== undefined ? `★ ${item.communityRating.toFixed(1)} / 10` : '—'],
    ['Genres', item.genres.join(' · ') || '—'],
    ['Platform', item.platform || '—'],
    ['Creator', item.creator || '—'],
    ['Length', item.runtime || '—'],
    ['Progress', item.progress || '—'],
    ['Tags', item.tags.join(' · ') || '—'],
    ['Added', item.dateAdded.slice(0, 10)],
    ['Started', item.dateStarted?.slice(0, 10) ?? '—'],
    ['Finished', item.dateFinished?.slice(0, 10) ?? '—'],
    ['Info source', item.source || 'Added manually'],
  ];

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={styles.screen}>
        <ScrollView contentContainerStyle={styles.modalContent}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Details</Text>
            <Pressable style={styles.smallBtn} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close details">
              <Text style={styles.btnText}>✕ Close</Text>
            </Pressable>
          </View>
          <Poster item={item} size="large" />
          <Text style={styles.detailsTitle}>{item.title}</Text>
          <Text style={styles.cardSub}>{item.format}{item.year ? ` · ${item.year}` : ''} · {item.status}{item.demo ? ' · Demo' : ''}</Text>
          {!!item.synopsis && <Text style={styles.bodyText}>{item.synopsis}</Text>}
          {!!item.notes && (<><Text style={styles.filterLabel}>Your notes</Text><Text style={styles.bodyText}>{item.notes}</Text></>)}
          <View style={styles.detailTable}>
            {rows.map(([k, v]) => (
              <View key={k} style={styles.detailRow}>
                <Text style={styles.detailKey}>{k}</Text>
                <Text style={styles.detailVal}>{v}</Text>
              </View>
            ))}
          </View>

          <View style={styles.actionRow}>
            <Pressable style={[styles.btn, styles.btnGold]} onPress={onEdit} accessibilityRole="button">
              <Text style={styles.btnGoldText}>✎ Edit</Text>
            </Pressable>
            <Pressable style={styles.btn} onPress={() => onUpdate({ favourite: !item.favourite })} accessibilityRole="button">
              <Text style={styles.btnText}>{item.favourite ? '♥ Favourited' : '♡ Favourite'}</Text>
            </Pressable>
            <Pressable style={styles.btn} onPress={refresh} accessibilityRole="button">
              <Text style={styles.btnText}>↻ Refresh info</Text>
            </Pressable>
            <Pressable style={[styles.btn, styles.btnDanger]} onPress={onDelete} accessibilityRole="button">
              <Text style={styles.btnDangerText}>Delete</Text>
            </Pressable>
          </View>
          {searching && <ActivityIndicator color={C.gold} style={{ marginVertical: 16 }} />}
          {!!error && <Text style={styles.errorText}>{error}</Text>}
          {matches && matches.length > 0 && (
            <View>
              <Text style={styles.filterLabel}>Pick the right match to refresh from</Text>
              <MatchList matches={matches} onPick={applyMatch} />
            </View>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

// ---------------- Add / Edit form ----------------
interface Draft {
  title: string; format: Format; status: Status; year: string; rating: string;
  genres: string; platform: string; posterUrl: string; synopsis: string; notes: string;
  creator: string; runtime: string; progress: string; tags: string; favourite: boolean;
  communityRating?: number; source: string;
}

function FormModal({ initial, library, onClose, onSave }: {
  initial: TitleItem | null; library: TitleItem[];
  onClose: () => void; onSave: (item: TitleItem) => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => initial ? {
    title: initial.title, format: initial.format, status: initial.status,
    year: initial.year ? String(initial.year) : '',
    rating: initial.personalRating !== undefined ? String(initial.personalRating) : '',
    genres: initial.genres.join(', '), platform: initial.platform, posterUrl: initial.posterUrl,
    synopsis: initial.synopsis, notes: initial.notes, creator: initial.creator,
    runtime: initial.runtime, progress: initial.progress, tags: initial.tags.join(', '),
    favourite: initial.favourite, communityRating: initial.communityRating, source: initial.source,
  } : {
    title: '', format: 'Movie', status: 'To Watch', year: '', rating: '', genres: '',
    platform: '', posterUrl: '', synopsis: '', notes: '', creator: '', runtime: '',
    progress: '', tags: '', favourite: false, source: '',
  });
  const initialJson = useRef(JSON.stringify(draft));
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchFormat, setSearchFormat] = useState<Format | 'Any'>('Any');
  const [error, setError] = useState('');
  const [titleError, setTitleError] = useState('');
  const justFilled = useRef(false);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));

  const findInfo = useCallback(async (query: string, format: Format | 'Any') => {
    if (query.trim().length < 2) { setMatches(null); return; }
    setSearching(true); setError('');
    try {
      const found = await cachedSearch(query, format);
      setMatches(found);
      if (found.length === 0) setError('No matches found. You can still fill everything in manually.');
    } catch {
      setMatches(null);
      setError('Could not reach the info sources — check your connection, or fill it in manually.');
    }
    setSearching(false);
  }, []);

  // Auto-search as the name is typed (debounced), unless we just filled it.
  useEffect(() => {
    if (justFilled.current) { justFilled.current = false; return; }
    if (draft.title.trim().length < 3) return;
    const t = setTimeout(() => findInfo(draft.title, searchFormat), 650);
    return () => clearTimeout(t);
  }, [draft.title, searchFormat, findInfo]);

  const applyMatch = async (m: Match) => {
    const full = await enrichMatch(m);
    justFilled.current = true;
    setDraft((d) => ({
      ...d,
      title: full.title,
      format: full.format,
      status: statusesForFormat(full.format).includes(d.status) ? d.status : defaultStatus(full.format),
      year: full.year ? String(full.year) : d.year,
      genres: full.genres.length ? full.genres.join(', ') : d.genres,
      platform: d.platform || full.platform,
      posterUrl: full.posterUrl || d.posterUrl,
      synopsis: full.synopsis || d.synopsis,
      creator: full.creator || d.creator,
      runtime: full.runtime || d.runtime,
      communityRating: full.communityRating ?? d.communityRating,
      source: full.source,
      // personal fields untouched: rating, notes, progress, tags, favourite
    }));
    setMatches(null);
  };

  const tryClose = () => {
    if (JSON.stringify(draft) !== initialJson.current) {
      Alert.alert('Discard changes?', 'You have unsaved changes in this form.', [
        { text: 'Keep editing', style: 'cancel' },
        { text: 'Discard', style: 'destructive', onPress: onClose },
      ]);
    } else onClose();
  };

  const save = () => {
    const title = draft.title.trim();
    if (!title) { setTitleError('Title is required.'); return; }
    setTitleError('');
    const year = draft.year.trim() ? parseInt(draft.year, 10) : undefined;
    if (draft.year.trim() && (!Number.isFinite(year) || (year as number) < 1800 || (year as number) > 2200)) {
      Alert.alert('Check the year', 'Release year should be a year like 2010.'); return;
    }
    const rating = draft.rating.trim() ? parseFloat(draft.rating) : undefined;
    if (draft.rating.trim() && (!Number.isFinite(rating) || (rating as number) < 0 || (rating as number) > 10)) {
      Alert.alert('Check the rating', 'Your rating should be between 0 and 10.'); return;
    }
    const now = new Date().toISOString();
    const item: TitleItem = {
      id: initial?.id ?? uid(),
      title, format: draft.format, status: draft.status, year,
      personalRating: rating, communityRating: draft.communityRating,
      genres: draft.genres.split(',').map((g) => g.trim()).filter(Boolean),
      platform: draft.platform.trim(), synopsis: draft.synopsis.trim(), notes: draft.notes.trim(),
      creator: draft.creator.trim(), runtime: draft.runtime.trim(), progress: draft.progress.trim(),
      tags: draft.tags.split(',').map((t) => t.trim()).filter(Boolean),
      posterUrl: draft.posterUrl.trim(), source: draft.source, favourite: draft.favourite,
      demo: initial?.demo,
      dateAdded: initial?.dateAdded ?? now,
      dateStarted: initial?.dateStarted,
      dateFinished: draft.status === 'Completed' ? (initial?.dateFinished ?? now) : undefined,
      updatedAt: now,
    };
    const dup = findDuplicate(library, title, draft.format, year, initial?.id);
    if (dup && !initial) {
      Alert.alert('Already in your vault?',
        `“${dup.title}” (${dup.format}${dup.year ? `, ${dup.year}` : ''}) is already in your library. Add this as a separate title anyway?`, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Add anyway', onPress: () => onSave(item) },
        ]);
      return;
    }
    onSave(item);
  };

  const field = (label: string, key: keyof Draft, placeholder: string, opts?: {
    multiline?: boolean; keyboard?: 'numeric' | 'decimal-pad' | 'url';
  }) => (
    <View style={styles.fieldBlock}>
      <Text style={styles.filterLabel}>{label}</Text>
      <TextInput style={[styles.input, opts?.multiline && styles.inputMulti]}
        value={String(draft[key] ?? '')}
        onChangeText={(v) => set(key, v as never)}
        placeholder={placeholder} placeholderTextColor={C.muted}
        multiline={opts?.multiline} keyboardType={opts?.keyboard ?? 'default'}
        accessibilityLabel={label} />
    </View>
  );

  return (
    <Modal visible animationType="slide" onRequestClose={tryClose}>
      <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.modalContent} keyboardShouldPersistTaps="handled">
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>{initial ? 'Edit title' : 'Add a title'}</Text>
            <Pressable style={styles.smallBtn} onPress={tryClose} accessibilityRole="button" accessibilityLabel="Close form">
              <Text style={styles.btnText}>✕ Close</Text>
            </Pressable>
          </View>
          <Text style={styles.mutedText}>Type just the name and pick a match — the info fills in automatically. Everything stays editable.</Text>

          {field('Title *', 'title', 'e.g. Interstellar')}
          {!!titleError && <Text style={styles.errorText}>{titleError}</Text>}
          <LabelledChips label="Search in" options={['Any format', ...FORMATS]}
            value={searchFormat === 'Any' ? 'Any format' : searchFormat}
            onChange={(v) => setSearchFormat(v === 'Any format' ? 'Any' : (v as Format))} />
          <Pressable style={[styles.btn, styles.btnGold]} accessibilityRole="button"
            onPress={() => findInfo(draft.title, searchFormat)}>
            <Text style={styles.btnGoldText}>{searching ? 'Searching…' : '⌕ Find info'}</Text>
          </Pressable>
          {searching && <ActivityIndicator color={C.gold} style={{ marginVertical: 12 }} />}
          {!!error && <Text style={styles.errorText}>{error}</Text>}
          {matches && matches.length > 0 && <MatchList matches={matches} onPick={applyMatch} />}

          <LabelledChips label="Format" options={FORMATS} value={draft.format}
            onChange={(v) => {
              const format = v as Format;
              setDraft((d) => ({
                ...d, format,
                status: statusesForFormat(format).includes(d.status) ? d.status : defaultStatus(format),
              }));
            }} />
          <LabelledChips label="Status" options={statusesForFormat(draft.format)} value={draft.status}
            onChange={(v) => set('status', v as Status)} />

          {field('Release year', 'year', 'e.g. 2010', { keyboard: 'numeric' })}
          {field('Your rating (0–10)', 'rating', 'e.g. 8.5', { keyboard: 'decimal-pad' })}
          {draft.communityRating !== undefined &&
            <Text style={styles.mutedText}>Community rating: ★ {draft.communityRating.toFixed(1)} (kept separate from yours)</Text>}
          {field('Genres (comma-separated)', 'genres', 'Action, Sci-Fi')}
          {field('Platform', 'platform', 'Netflix, Prime Video, Steam…')}
          {field('Creator / author / director', 'creator', 'e.g. Christopher Nolan')}
          {field('Length', 'runtime', 'e.g. 2h 28m, 3 seasons · 24 episodes, 412 pages')}
          {field('Progress', 'progress', 'e.g. Season 2, Episode 5 · Chapter 40 · 12 hours')}
          {field('Tags (comma-separated)', 'tags', 'rewatch, comfort, with friends')}
          {field('Poster image URL', 'posterUrl', 'https://…', { keyboard: 'url' })}
          {!!draft.posterUrl && (
            <Poster item={{ title: draft.title || 'Preview', format: draft.format, posterUrl: draft.posterUrl }} size="card" />
          )}
          {field('Synopsis', 'synopsis', 'A short description…', { multiline: true })}
          {field('Personal notes', 'notes', 'Why you saved it, where you left off…', { multiline: true })}

          <View style={styles.switchRow}>
            <Text style={styles.bodyText}>Favourite</Text>
            <Switch value={draft.favourite} onValueChange={(v) => set('favourite', v)}
              trackColor={{ true: C.gold }} accessibilityLabel="Favourite" />
          </View>

          <View style={styles.actionRow}>
            <Pressable style={[styles.btn, styles.btnGold]} onPress={save} accessibilityRole="button">
              <Text style={styles.btnGoldText}>{initial ? 'Save changes' : 'Add to vault'}</Text>
            </Pressable>
            <Pressable style={styles.btn} onPress={tryClose} accessibilityRole="button">
              <Text style={styles.btnText}>Cancel</Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ---------------- Import / export ----------------
async function shareTextFile(filename: string, contents: string, mimeType: string) {
  const uri = `${FileSystem.cacheDirectory}${filename}`;
  await FileSystem.writeAsStringAsync(uri, contents);
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(uri, { mimeType, dialogTitle: filename });
  } else {
    Alert.alert('Sharing unavailable', `Saved to ${uri}`);
  }
}

interface PreviewRow { candidate: ImportCandidate; state: 'new' | 'in-library' | 'duplicate-in-sheet'; checked: boolean }

function ImportModal({ library, onClose, showToast, onImport, onReplaceLibrary, onUpdateItem }: {
  library: TitleItem[]; onClose: () => void;
  showToast: (m: string, u?: () => void) => void;
  onImport: (items: TitleItem[]) => void;
  onReplaceLibrary: (items: TitleItem[]) => void;
  onUpdateItem: (id: string, patch: Partial<TitleItem>) => void;
}) {
  const [tab, setTab] = useState<'names' | 'backup'>('names');
  const [link, setLink] = useState('');
  const [paste, setPaste] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<PreviewRow[] | null>(null);
  const [sheets, setSheets] = useState<{ name: string; rows: string[][] }[] | null>(null);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [defaultFormat, setDefaultFormat] = useState<Format | 'Auto'>('Auto');
  const [defaultStatusMode, setDefaultStatusMode] = useState('Auto');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [summary, setSummary] = useState('');
  const cancelRef = useRef(false);

  const buildPreview = (rows: string[][]) => {
    const candidates = rowsToCandidates(rows);
    if (candidates.length === 0) {
      setError('No names found in that sheet. Check the first column has titles, or download the template to see the shape.');
      setPreview(null);
      return;
    }
    setError('');
    setSummary('');
    setPreview(classifyCandidates(candidates, library).map((r) => ({
      ...r, checked: r.state === 'new',
    })));
  };

  const pickFile = async () => {
    setError('');
    const result = await DocumentPicker.getDocumentAsync({
      type: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-excel', 'text/csv', 'text/tab-separated-values', 'text/plain', '*/*'],
      copyToCacheDirectory: true,
    });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    setBusy(`Reading ${asset.name}…`);
    try {
      if (/\.xlsx?$/i.test(asset.name)) {
        const base64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.Base64 });
        const wb = XLSX.read(base64, { type: 'base64' });
        const parsed = wb.SheetNames.map((name) => ({
          name,
          rows: XLSX.utils.sheet_to_json<string[]>(wb.Sheets[name], { header: 1, raw: false, defval: '' })
            .map((r) => r.map((c) => String(c ?? ''))),
        }));
        setSheets(parsed);
        setSheetIdx(0);
        buildPreview(parsed[0].rows);
      } else {
        const text = await FileSystem.readAsStringAsync(asset.uri);
        setSheets(null);
        buildPreview(parseDelimited(text));
      }
    } catch {
      setError('That file could not be read. Try downloading the sheet again as .xlsx or .csv.');
    }
    setBusy('');
  };

  const fetchLink = async () => {
    const url = googleSheetsCsvUrl(link.trim());
    if (!url) { setError('That does not look like a Google Sheets link. Paste the full share link, or upload the file instead.'); return; }
    setBusy('Fetching your sheet…'); setError('');
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'ScreenVault/1.0' } });
      const text = await res.text();
      if (!res.ok || /<html|sign in|accounts\.google/i.test(text.slice(0, 500))) {
        setError('That sheet looks private. In Google Sheets, set sharing to “Anyone with the link”, or download it as .xlsx/.csv and upload it here. Screen Vault never asks for your Google password.');
      } else {
        setSheets(null);
        buildPreview(parseDelimited(text, ','));
      }
    } catch {
      setError('Could not fetch that sheet. Check your connection, or upload the file instead.');
    }
    setBusy('');
  };

  const parsePaste = () => {
    const lines = paste.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) { setError('Paste at least one name, one per line.'); return; }
    setSheets(null);
    // If it looks like CSV with headers, parse properly; else one name per line.
    if (lines[0].includes(',') || lines[0].includes('\t')) buildPreview(parseDelimited(paste));
    else buildPreview(lines.map((l) => [l]));
  };

  const statusFor = (format: Format, sheetStatus: string): Status => {
    if (sheetStatus) return mapStatus(sheetStatus, format);
    if (defaultStatusMode === 'Wishlist') return 'Wishlist';
    if (defaultStatusMode === 'Completed') return 'Completed';
    if (defaultStatusMode === 'In progress') return inProgressStatus(format);
    return defaultStatus(format);
  };

  const runImport = async () => {
    if (!preview) return;
    const selected = preview.filter((r) => r.checked);
    if (selected.length === 0) { setError('Tick at least one title to import.'); return; }
    cancelRef.current = false;
    const now = new Date().toISOString();
    const items: TitleItem[] = selected.map(({ candidate }) => {
      const format = candidate.format ?? (defaultFormat === 'Auto' ? 'Movie' : defaultFormat);
      return {
        id: uid(), title: candidate.title, format,
        status: statusFor(format, candidate.status),
        year: candidate.year, personalRating: candidate.rating,
        genres: candidate.genres, platform: candidate.platform, synopsis: '',
        notes: candidate.notes, creator: '', runtime: '', progress: '', tags: [],
        posterUrl: '', source: '', favourite: false,
        dateAdded: now, updatedAt: now,
        dateFinished: statusFor(format, candidate.status) === 'Completed' ? now : undefined,
      };
    });
    // Save immediately so nothing is lost, then enrich one by one.
    onImport(items);
    const skipped = preview.length - selected.length;
    let enriched = 0;
    const withoutInfo: string[] = [];
    setProgress({ done: 0, total: items.length });
    for (let i = 0; i < items.length; i++) {
      if (cancelRef.current) break;
      const item = items[i];
      try {
        const formatHint = selected[i].candidate.format ?? (defaultFormat === 'Auto' ? 'Any' : defaultFormat);
        const matches = await cachedSearch(item.title, formatHint);
        const exact = matches.find((m) => normalizeTitle(m.title) === normalizeTitle(item.title)) ?? matches[0];
        if (exact) {
          const full = await enrichMatch(exact);
          onUpdateItem(item.id, {
            format: selected[i].candidate.format ?? full.format,
            status: statusFor(selected[i].candidate.format ?? full.format, selected[i].candidate.status),
            year: item.year ?? full.year,
            genres: item.genres.length ? item.genres : full.genres,
            platform: item.platform || full.platform,
            synopsis: full.synopsis, creator: full.creator, runtime: full.runtime,
            posterUrl: full.posterUrl, communityRating: full.communityRating, source: full.source,
          });
          enriched++;
        } else withoutInfo.push(item.title);
      } catch {
        withoutInfo.push(item.title);
      }
      setProgress({ done: i + 1, total: items.length });
    }
    setProgress(null);
    setPreview(null);
    const cancelled = cancelRef.current;
    setSummary(
      `${cancelled ? 'Import stopped — titles already added were kept. ' : ''}` +
      `Added ${plural(items.length, 'title')}: ${enriched} with info filled in` +
      `${withoutInfo.length ? `, ${withoutInfo.length} without info (${withoutInfo.slice(0, 5).join(', ')}${withoutInfo.length > 5 ? '…' : ''}) — use Refresh info on those later` : ''}` +
      `${skipped ? `, ${skipped} skipped as duplicates` : ''}.`,
    );
    showToast(`Imported ${plural(items.length, 'title')} into your vault.`, () => {
      const ids = new Set(items.map((i) => i.id));
      onReplaceLibrary(library.filter((i) => !ids.has(i.id)));
    });
  };

  const importBackup = async () => {
    setError('');
    const result = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'text/csv', '*/*'], copyToCacheDirectory: true });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    try {
      const text = await FileSystem.readAsStringAsync(asset.uri);
      let items: TitleItem[] = [];
      if (/\.json$/i.test(asset.name) || text.trim().startsWith('[')) {
        const parsed = JSON.parse(text) as TitleItem[];
        if (!Array.isArray(parsed)) throw new Error('not a list');
        items = parsed.filter((i) => i && typeof i.title === 'string').map((i) => ({
          ...i, id: i.id || uid(), genres: i.genres ?? [], tags: i.tags ?? [],
          dateAdded: i.dateAdded ?? new Date().toISOString(), updatedAt: new Date().toISOString(),
        }));
      } else {
        const candidates = rowsToCandidates(parseDelimited(text));
        const now = new Date().toISOString();
        items = candidates.map((c) => {
          const format = c.format ?? 'Movie';
          return {
            id: uid(), title: c.title, format, status: statusFor(format, c.status),
            year: c.year, personalRating: c.rating, genres: c.genres, platform: c.platform,
            synopsis: '', notes: c.notes, creator: '', runtime: '', progress: '', tags: [],
            posterUrl: '', source: '', favourite: false, dateAdded: now, updatedAt: now,
          };
        });
      }
      if (items.length === 0) { setError('No titles found in that backup file.'); return; }
      Alert.alert('Import backup?',
        `Found ${plural(items.length, 'title')}. Add them to your current library, or replace your library with this backup?`, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Add to library', onPress: () => { onImport(items); showToast(`Added ${plural(items.length, 'title')} from backup.`); } },
          { text: 'Replace library', style: 'destructive', onPress: () => { onReplaceLibrary(items); showToast('Library replaced from backup.'); } },
        ]);
    } catch {
      setError('That backup file could not be read. Use a JSON or CSV file exported from Screen Vault.');
    }
  };

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.modalContent} keyboardShouldPersistTaps="handled">
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Import names</Text>
            <Pressable style={styles.smallBtn} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close import">
              <Text style={styles.btnText}>✕ Close</Text>
            </Pressable>
          </View>
          <LabelledChips label="Import type" options={['Google Sheets / names', 'Backup & export']}
            value={tab === 'names' ? 'Google Sheets / names' : 'Backup & export'}
            onChange={(v) => setTab(v === 'names' || v.startsWith('Google') ? 'names' : 'backup')} />

          {tab === 'names' ? (
            <View>
              <Text style={styles.mutedText}>
                Bring in a sheet of names and keep them here. A sheet with just names works;
                Format, Status, Year, Rating, Genre, Platform and Notes columns are read when present.
              </Text>
              <Pressable style={[styles.btn, styles.btnGold]} onPress={pickFile} accessibilityRole="button">
                <Text style={styles.btnGoldText}>⇪ Upload sheet (.xlsx, .csv, .tsv)</Text>
              </Pressable>
              <Text style={styles.filterLabel}>…or paste a Google Sheets share link</Text>
              <TextInput style={styles.input} value={link} onChangeText={setLink}
                placeholder="https://docs.google.com/spreadsheets/d/…" placeholderTextColor={C.muted}
                autoCapitalize="none" keyboardType="url" accessibilityLabel="Google Sheets share link" />
              <Pressable style={styles.btn} onPress={fetchLink} accessibilityRole="button">
                <Text style={styles.btnText}>Fetch sheet from link</Text>
              </Pressable>
              <Text style={styles.filterLabel}>…or paste names, one per line</Text>
              <TextInput style={[styles.input, styles.inputMulti]} value={paste} onChangeText={setPaste}
                placeholder={'Interstellar\nFrieren\nPortal 2'} placeholderTextColor={C.muted}
                multiline accessibilityLabel="Paste names, one per line" />
              <Pressable style={styles.btn} onPress={parsePaste} accessibilityRole="button">
                <Text style={styles.btnText}>Preview pasted names</Text>
              </Pressable>
              <Pressable style={styles.btn} accessibilityRole="button"
                onPress={() => shareTextFile('screen-vault-template.csv', TEMPLATE_CSV, 'text/csv')}>
                <Text style={styles.btnText}>Download sample template</Text>
              </Pressable>
            </View>
          ) : (
            <View>
              <Text style={styles.mutedText}>Your library lives on this device. Export a backup to keep a copy or move it to another phone.</Text>
              <Pressable style={[styles.btn, styles.btnGold]} accessibilityRole="button"
                onPress={() => shareTextFile('screen-vault-backup.json', JSON.stringify(library, null, 2), 'application/json')}>
                <Text style={styles.btnGoldText}>Export backup (JSON)</Text>
              </Pressable>
              <Pressable style={styles.btn} accessibilityRole="button"
                onPress={() => shareTextFile('screen-vault-library.csv', toCsv(library), 'text/csv')}>
                <Text style={styles.btnText}>Export library (CSV)</Text>
              </Pressable>
              <Pressable style={styles.btn} onPress={importBackup} accessibilityRole="button">
                <Text style={styles.btnText}>Import backup file</Text>
              </Pressable>
            </View>
          )}

          {!!busy && <View style={styles.center}><ActivityIndicator color={C.gold} /><Text style={styles.mutedText}>{busy}</Text></View>}
          {!!error && <Text style={styles.errorText}>{error}</Text>}
          {!!summary && <Text style={styles.successText} accessibilityLiveRegion="polite">{summary}</Text>}

          {sheets && sheets.length > 1 && (
            <LabelledChips label="Sheet tab" options={sheets.map((s) => s.name)}
              value={sheets[sheetIdx].name}
              onChange={(name) => {
                const idx = sheets.findIndex((s) => s.name === name);
                setSheetIdx(idx);
                buildPreview(sheets[idx].rows);
              }} />
          )}

          {preview && (
            <View>
              <Text style={styles.modalTitle}>Preview</Text>
              <Text style={styles.mutedText}>
                {plural(preview.length, 'name')} found · {preview.filter((r) => r.checked).length} selected.
                Duplicates start unticked.
              </Text>
              <LabelledChips label="Default format (when the sheet doesn't say)"
                options={['Auto-detect', ...FORMATS]}
                value={defaultFormat === 'Auto' ? 'Auto-detect' : defaultFormat}
                onChange={(v) => setDefaultFormat(v === 'Auto-detect' ? 'Auto' : (v as Format))} />
              <LabelledChips label="Default status"
                options={['Auto', 'Wishlist', 'In progress', 'Completed']}
                value={defaultStatusMode} onChange={setDefaultStatusMode} />
              {preview.map((row, idx) => (
                <Pressable key={idx} style={styles.previewRow} accessibilityRole="checkbox"
                  accessibilityState={{ checked: row.checked }}
                  accessibilityLabel={`${row.candidate.title}, ${row.state === 'new' ? 'new' : row.state === 'in-library' ? 'already in your library' : 'duplicate in sheet'}`}
                  onPress={() => setPreview((p) => p?.map((r, i) => (i === idx ? { ...r, checked: !r.checked } : r)) ?? null)}>
                  <Text style={styles.checkbox}>{row.checked ? '☑' : '☐'}</Text>
                  <View style={styles.matchBody}>
                    <Text style={styles.matchTitle} numberOfLines={1}>{row.candidate.title}</Text>
                    <Text style={styles.cardSub}>
                      {row.state === 'new' ? 'New' : row.state === 'in-library' ? 'Already in your library' : 'Duplicate in sheet'}
                      {row.candidate.format ? ` · ${row.candidate.format}` : ''}
                      {row.candidate.year ? ` · ${row.candidate.year}` : ''}
                    </Text>
                  </View>
                </Pressable>
              ))}
              {progress ? (
                <View style={styles.center}>
                  <ActivityIndicator color={C.gold} />
                  <Text style={styles.bodyText} accessibilityLiveRegion="polite">
                    Fetching info {progress.done} of {progress.total}…
                  </Text>
                  <Pressable style={styles.btn} onPress={() => { cancelRef.current = true; }} accessibilityRole="button">
                    <Text style={styles.btnText}>Cancel (keeps imported titles)</Text>
                  </Pressable>
                </View>
              ) : (
                <Pressable style={[styles.btn, styles.btnGold]} onPress={runImport} accessibilityRole="button">
                  <Text style={styles.btnGoldText}>
                    Import {preview.filter((r) => r.checked).length} titles & fetch info
                  </Text>
                </Pressable>
              )}
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}


// ---------------- Account (Supabase login + sync) ----------------
function friendlyAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('invalid login credentials')) return 'That email and password do not match an account. Check them, or create an account below.';
  if (m.includes('email not confirmed')) return 'Your email is not confirmed yet. Open the confirmation link we emailed you, then sign in.';
  if (m.includes('already registered') || m.includes('already exists')) return 'An account with this email already exists — sign in instead.';
  if (m.includes('password') && (m.includes('least') || m.includes('weak') || m.includes('short'))) return 'Choose a longer password (at least 6 characters).';
  if (m.includes('rate limit') || m.includes('too many')) return 'Too many attempts — wait a minute and try again.';
  if (m.includes('network') || m.includes('fetch')) return 'No connection right now. Your library is safe on this device; try again when you are online.';
  return message;
}

function AccountModal({ session, syncStatus, onClose, showToast, onSyncNow }: {
  session: Session | null; syncStatus: string;
  onClose: () => void; showToast: (msg: string) => void; onSyncNow: () => void;
}) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const submit = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Enter a valid email address.'); return;
    }
    if (password.length < 6) {
      setError('Choose a password of at least 6 characters.'); return;
    }
    setBusy(true); setError(''); setNotice('');
    try {
      if (mode === 'signup') {
        const { data, error: err } = await supabase.auth.signUp({
          email: cleanEmail, password,
        });
        if (err) throw err;
        if (!data.session) {
          setNotice('Account created. We emailed you a confirmation link — open it, then come back and sign in. Your library on this device will import into your account.');
          setMode('signin');
        } else {
          showToast('Account created — syncing your library.');
          onClose();
        }
      } else {
        const { error: err } = await supabase.auth.signInWithPassword({
          email: cleanEmail, password,
        });
        if (err) throw err;
        onClose();
      }
    } catch (e) {
      setError(friendlyAuthError(e instanceof Error ? e.message : 'Something went wrong. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  const resetPassword = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) { setError('Type your email above first, then tap Forgot password.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const { error: err } = await supabase.auth.resetPasswordForEmail(cleanEmail);
      if (err) throw err;
      setNotice('Password reset email sent — check your inbox.');
    } catch (e) {
      setError(friendlyAuthError(e instanceof Error ? e.message : 'Could not send the reset email.'));
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    setBusy(true);
    try {
      await supabase.auth.signOut();
      showToast('Signed out. Your library stays on this device.');
      onClose();
    } catch {
      setError('Could not sign out right now. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.modalContent} keyboardShouldPersistTaps="handled">
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>👤 Account</Text>
            <Pressable style={styles.smallBtn} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close account">
              <Text style={styles.btnText}>✕ Close</Text>
            </Pressable>
          </View>

          {session ? (
            <View>
              <Text style={styles.bodyText}>Signed in as {session.user.email}</Text>
              <Text style={styles.mutedText}>
                Your library syncs to your account, so it follows you across phone, laptop and web.
                Demo titles stay on this device only.
              </Text>
              <Text style={styles.syncLine} accessibilityLiveRegion="polite">{syncStatus}</Text>
              <Pressable style={[styles.btn, styles.btnGold]} onPress={onSyncNow} accessibilityRole="button">
                <Text style={styles.btnGoldText}>↻ Sync now</Text>
              </Pressable>
              <Pressable style={[styles.btn, styles.btnDanger]} onPress={signOut} disabled={busy}
                accessibilityRole="button" accessibilityLabel="Sign out">
                <Text style={styles.btnDangerText}>{busy ? 'Signing out…' : 'Sign out'}</Text>
              </Pressable>
              <Text style={styles.mutedText}>
                Signing out keeps everything on this device — nothing is deleted.
              </Text>
            </View>
          ) : (
            <View>
              <Text style={styles.mutedText}>
                Sign in to sync your library across devices. Screen Vault keeps working
                fully on this device without an account — nothing is uploaded while you
                are signed out. On first sign-in, the titles on this device import into
                your account automatically (demo titles excluded).
              </Text>
              <LabelledChips label="Account" options={['Sign in', 'Create account']}
                value={mode === 'signin' ? 'Sign in' : 'Create account'}
                onChange={(v) => { setMode(v === 'Sign in' ? 'signin' : 'signup'); setError(''); setNotice(''); }} />
              <Text style={styles.filterLabel}>Email</Text>
              <TextInput style={styles.input} value={email} onChangeText={setEmail}
                placeholder="you@example.com" placeholderTextColor={C.muted}
                autoCapitalize="none" autoCorrect={false} keyboardType="email-address"
                textContentType="emailAddress" accessibilityLabel="Email address" />
              <Text style={styles.filterLabel}>Password</Text>
              <TextInput style={styles.input} value={password} onChangeText={setPassword}
                placeholder="At least 6 characters" placeholderTextColor={C.muted}
                secureTextEntry autoCapitalize="none" autoCorrect={false}
                textContentType={mode === 'signup' ? 'newPassword' : 'password'}
                accessibilityLabel="Password" returnKeyType="go" onSubmitEditing={submit} />
              {!!error && <Text style={styles.errorText} accessibilityLiveRegion="polite">{error}</Text>}
              {!!notice && <Text style={styles.successText} accessibilityLiveRegion="polite">{notice}</Text>}
              <Pressable style={[styles.btn, styles.btnGold]} onPress={submit} disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={mode === 'signup' ? 'Create account' : 'Sign in'}>
                <Text style={styles.btnGoldText}>
                  {busy ? 'Please wait…' : mode === 'signup' ? 'Create account & sync' : 'Sign in & sync'}
                </Text>
              </Pressable>
              {mode === 'signin' && (
                <Pressable style={styles.btn} onPress={resetPassword} disabled={busy}
                  accessibilityRole="button" accessibilityLabel="Forgot password">
                  <Text style={styles.btnText}>Forgot password?</Text>
                </Pressable>
              )}
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ---------------- Watch-next picker ----------------
function PickerModal({ library, onClose, onDetails, onStart }: {
  library: TitleItem[]; onClose: () => void;
  onDetails: (id: string) => void; onStart: (item: TitleItem) => void;
}) {
  const [format, setFormat] = useState<Format | 'Any'>('Any');
  const [genre, setGenre] = useState('Any');
  const [timeLabel, setTimeLabel] = useState('Any time');
  const [minRating, setMinRating] = useState(0);
  const [includeInProgress, setIncludeInProgress] = useState(false);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [pick, setPick] = useState<TitleItem | null>(null);
  const [spinning, setSpinning] = useState<TitleItem | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const genres = useMemo(
    () => ['Any', ...Array.from(new Set(library.flatMap((i) => i.genres))).sort()], [library]);
  const timeMap: Record<string, number | null> = {
    'Any time': null, 'Under 30 min': 30, 'About an hour': 75,
    'A full evening': 240, 'A weekend project': null,
  };
  const pool = useMemo(() => pickerPool(library, {
    format, genre, maxMinutes: timeMap[timeLabel], minRating, includeInProgress,
  }, excluded), [library, format, genre, timeLabel, minRating, includeInProgress, excluded]);

  const spin = () => {
    if (pool.length === 0) return;
    const chosen = weightedPick(pool, Math.random, Date.now());
    if (!chosen) return;
    setPick(null);
    let ticks = 0;
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(() => {
      ticks++;
      setSpinning(pool[Math.floor(Math.random() * pool.length)]);
      if (ticks >= 10) {
        if (timer.current) clearInterval(timer.current);
        setSpinning(null);
        setPick(chosen);
      }
    }, 90);
  };

  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);
  const shown = spinning ?? pick;

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <ScrollView style={styles.screen} contentContainerStyle={styles.modalContent}>
        <View style={styles.modalHeader}>
          <Text style={styles.modalTitle}>🎲 Watch next</Text>
          <Pressable style={styles.smallBtn} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close picker">
            <Text style={styles.btnText}>✕ Close</Text>
          </Pressable>
        </View>
        <Text style={styles.mutedText}>One pick from your own list. No more scrolling forever deciding.</Text>

        <LabelledChips label="Format" options={['Any', ...FORMATS]} value={format}
          onChange={(v) => { setFormat(v as Format | 'Any'); setPick(null); }} />
        <LabelledChips label="Mood / genre" options={genres} value={genre}
          onChange={(v) => { setGenre(v); setPick(null); }} />
        <LabelledChips label="Time available" options={Object.keys(timeMap)} value={timeLabel}
          onChange={(v) => { setTimeLabel(v); setPick(null); }} />
        <LabelledChips label="Minimum community rating" options={['Any', '★ 7+', '★ 8+', '★ 9+']}
          value={minRating === 0 ? 'Any' : `★ ${minRating}+`}
          onChange={(v) => { setMinRating(v === 'Any' ? 0 : parseInt(v.replace(/\D/g, ''), 10)); setPick(null); }} />
        <View style={styles.switchRow}>
          <Text style={styles.bodyText}>Include things already in progress</Text>
          <Switch value={includeInProgress} onValueChange={(v) => { setIncludeInProgress(v); setPick(null); }}
            trackColor={{ true: C.gold }} accessibilityLabel="Include in-progress titles" />
        </View>

        <Text style={styles.countText} accessibilityLiveRegion="polite">
          {plural(pool.length, 'title')} match{pool.length === 1 ? 'es' : ''} right now
        </Text>

        {library.length === 0 ? (
          <Text style={styles.mutedText}>Your vault is empty — add or import some titles first, then come back for a pick.</Text>
        ) : pool.length === 0 && !shown ? (
          <View>
            <Text style={styles.mutedText}>
              Nothing matches those filters{excluded.size ? ' (you have skipped everything that did)' : ''}.
              Loosen a filter{excluded.size ? ' or reset your skips' : ''}.
            </Text>
            {excluded.size > 0 && (
              <Pressable style={styles.btn} onPress={() => setExcluded(new Set())} accessibilityRole="button">
                <Text style={styles.btnText}>Reset skips</Text>
              </Pressable>
            )}
          </View>
        ) : (
          <Pressable style={[styles.btn, styles.btnGold]} onPress={spin} accessibilityRole="button">
            <Text style={styles.btnGoldText}>{pick ? '🎲 Pick again' : '🎲 Pick for me'}</Text>
          </Pressable>
        )}

        {shown && (
          <View style={styles.pickCard} accessibilityLiveRegion="polite">
            <Poster item={shown} size="large" />
            <Text style={styles.detailsTitle}>{shown.title}</Text>
            <Text style={styles.cardSub}>
              {shown.format}{shown.year ? ` · ${shown.year}` : ''} · {shown.status}
              {shown.runtime ? ` · ${shown.runtime}` : ''}{shown.platform ? ` · ${shown.platform}` : ''}
            </Text>
            <Text style={styles.cardRating}>
              {shown.personalRating !== undefined ? `★ ${shown.personalRating.toFixed(1)} yours  ` : ''}
              {shown.communityRating !== undefined ? `★ ${shown.communityRating.toFixed(1)} community` : ''}
            </Text>
            {!!shown.synopsis && <Text style={styles.bodyText} numberOfLines={4}>{shown.synopsis}</Text>}
            {pick && !spinning && <Text style={styles.whyText}>✦ {whyThisOne(pick, pool.length ? pool : [pick])}</Text>}
            {pick && !spinning && (
              <View style={styles.actionRow}>
                <Pressable style={[styles.btn, styles.btnGold]} accessibilityRole="button"
                  onPress={() => { onStart(pick); onClose(); }}>
                  <Text style={styles.btnGoldText}>
                    ▶ Start {pick.format === 'Book' || pick.format === 'Manga' ? 'reading' : pick.format === 'Game' ? 'playing' : 'watching'}
                  </Text>
                </Pressable>
                <Pressable style={styles.btn} onPress={() => onDetails(pick.id)} accessibilityRole="button">
                  <Text style={styles.btnText}>Details</Text>
                </Pressable>
                <Pressable style={styles.btn} accessibilityRole="button"
                  onPress={() => {
                    setExcluded((s) => new Set(s).add(pick.id));
                    setPick(null);
                  }}>
                  <Text style={styles.btnText}>Not tonight</Text>
                </Pressable>
              </View>
            )}
          </View>
        )}
      </ScrollView>
    </Modal>
  );
}

// ---------------- Styles ----------------
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  center: { alignItems: 'center', justifyContent: 'center', gap: 12, paddingVertical: 20 },
  listContent: { padding: 16, paddingTop: 56, paddingBottom: 40 },
  modalContent: { padding: 16, paddingTop: 56, paddingBottom: 48, gap: 10 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 },
  logo: { color: C.cream, fontFamily: SERIF, fontSize: 19, letterSpacing: 2 },
  logoSub: { color: C.muted, fontSize: 9, letterSpacing: 2 },
  eyebrow: { color: C.gold, fontSize: 11, letterSpacing: 3, fontWeight: '700' },
  hero: { color: C.cream, fontFamily: SERIF, fontSize: 40, lineHeight: 44, marginVertical: 8 },
  heroSub: { color: C.taupe, fontSize: 15, lineHeight: 21, marginBottom: 16 },
  statsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 14 },
  statCard: {
    flexBasis: '47%', flexGrow: 1, backgroundColor: C.panel, borderColor: C.border,
    borderWidth: 1, borderRadius: 18, padding: 14,
  },
  statNum: { color: C.goldBright, fontFamily: SERIF, fontSize: 30 },
  statLabel: { color: C.cream, fontSize: 10, letterSpacing: 2, fontWeight: '700', marginTop: 2 },
  statSub: { color: C.muted, fontSize: 12, marginTop: 2 },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginVertical: 8 },
  btn: {
    minHeight: 46, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 10,
    borderRadius: 999, borderWidth: 1, borderColor: C.border, backgroundColor: C.panel2,
  },
  btnGold: { backgroundColor: C.gold, borderColor: C.gold },
  btnText: { color: C.cream, fontSize: 14, fontWeight: '600' },
  btnGoldText: { color: '#1A1206', fontSize: 14, fontWeight: '800' },
  btnDanger: { borderColor: C.danger },
  btnDangerText: { color: C.danger, fontSize: 14, fontWeight: '700' },
  smallBtn: {
    minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 999,
    borderWidth: 1, borderColor: C.border, backgroundColor: C.panel2,
  },
  syncLine: { color: C.muted, fontSize: 12.5, marginBottom: 6 },
  demoBar: {
    borderWidth: 1, borderColor: C.gold, borderRadius: 14, padding: 12,
    backgroundColor: '#241B0D', marginBottom: 10, minHeight: 44, justifyContent: 'center',
  },
  demoText: { color: C.goldBright, fontSize: 13 },
  chipRow: { flexDirection: 'row', gap: 8, paddingVertical: 6, paddingRight: 8 },
  chip: {
    minHeight: 40, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 999,
    borderWidth: 1, borderColor: C.border, backgroundColor: C.panel,
  },
  chipActive: { backgroundColor: C.gold, borderColor: C.gold },
  chipText: { color: C.taupe, fontSize: 13, fontWeight: '600' },
  chipTextActive: { color: '#1A1206', fontWeight: '800' },
  filterBlock: { marginTop: 6 },
  filterLabel: { color: C.gold, fontSize: 10, letterSpacing: 2, fontWeight: '700', marginTop: 12, marginBottom: 2 },
  searchRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  searchInput: {
    flex: 1, minHeight: 48, backgroundColor: C.panel, borderColor: C.border, borderWidth: 1,
    borderRadius: 14, color: C.cream, paddingHorizontal: 14, fontSize: 15,
  },
  clearBtn: {
    width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 14,
    borderWidth: 1, borderColor: C.border, backgroundColor: C.panel2,
  },
  countRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginVertical: 10 },
  countText: { color: C.taupe, fontSize: 14, fontWeight: '600', marginVertical: 8 },
  gridRow: { gap: 12 },
  card: {
    flex: 1, backgroundColor: C.panel, borderColor: C.border, borderWidth: 1,
    borderRadius: 20, overflow: 'hidden', marginBottom: 12, maxWidth: '49%',
  },
  cardList: { flexDirection: 'row', maxWidth: '100%' },
  cardBody: { padding: 12, gap: 3, flex: 1 },
  cardTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  statusPill: {
    color: C.goldBright, fontSize: 10, fontWeight: '800', letterSpacing: 1,
    borderWidth: 1, borderColor: C.gold, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3,
    overflow: 'hidden',
  },
  heart: { color: C.muted, fontSize: 22, paddingHorizontal: 4 },
  heartOn: { color: C.goldBright },
  cardMeta: { color: C.muted, fontSize: 11, letterSpacing: 1, textTransform: 'uppercase' },
  cardTitle: { color: C.cream, fontFamily: SERIF, fontSize: 18, lineHeight: 22 },
  cardSub: { color: C.taupe, fontSize: 12.5, lineHeight: 17 },
  cardRating: { color: C.goldBright, fontSize: 12.5, fontWeight: '700' },
  poster: { borderRadius: 14, backgroundColor: C.panel2 },
  posterCard: { width: '100%', aspectRatio: 2 / 3, maxHeight: 240 },
  posterLarge: { width: '100%', aspectRatio: 16 / 10, maxHeight: 320 },
  posterThumb: { width: 52, height: 72 },
  posterFallback: { alignItems: 'center', justifyContent: 'center', padding: 10, gap: 6 },
  posterIcon: { fontSize: 30 },
  posterTitle: { color: C.cream, fontFamily: SERIF, fontSize: 16, textAlign: 'center' },
  posterMark: { color: C.gold, fontSize: 8, letterSpacing: 3 },
  empty: { alignItems: 'center', gap: 12, paddingVertical: 48, paddingHorizontal: 20 },
  emptyIcon: { fontSize: 44 },
  emptyTitle: { color: C.cream, fontFamily: SERIF, fontSize: 26 },
  mutedText: { color: C.taupe, fontSize: 14, lineHeight: 20 },
  bodyText: { color: C.cream, fontSize: 15, lineHeight: 22 },
  errorText: { color: C.danger, fontSize: 14, lineHeight: 20, marginVertical: 6 },
  successText: { color: C.ok, fontSize: 14, lineHeight: 20, marginVertical: 6 },
  footer: { color: C.muted, fontSize: 11, letterSpacing: 1, textAlign: 'center', marginTop: 28, lineHeight: 17 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  modalTitle: { color: C.cream, fontFamily: SERIF, fontSize: 28 },
  detailsTitle: { color: C.cream, fontFamily: SERIF, fontSize: 32, lineHeight: 36, marginTop: 12 },
  detailTable: {
    backgroundColor: C.panel, borderColor: C.border, borderWidth: 1,
    borderRadius: 18, padding: 14, gap: 8, marginVertical: 12,
  },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 16 },
  detailKey: { color: C.muted, fontSize: 13, fontWeight: '700' },
  detailVal: { color: C.cream, fontSize: 13.5, flexShrink: 1, textAlign: 'right' },
  fieldBlock: { gap: 4 },
  input: {
    minHeight: 48, backgroundColor: C.panel, borderColor: C.border, borderWidth: 1,
    borderRadius: 14, color: C.cream, paddingHorizontal: 14, paddingVertical: 10, fontSize: 15,
  },
  inputMulti: { minHeight: 84, textAlignVertical: 'top' },
  switchRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    minHeight: 52, gap: 16,
  },
  matchRow: {
    flexDirection: 'row', gap: 12, backgroundColor: C.panel, borderColor: C.border,
    borderWidth: 1, borderRadius: 16, padding: 10, marginVertical: 5, minHeight: 92,
  },
  matchBody: { flex: 1, gap: 2 },
  matchTitle: { color: C.cream, fontFamily: SERIF, fontSize: 17 },
  previewRow: {
    flexDirection: 'row', gap: 12, alignItems: 'center', backgroundColor: C.panel,
    borderColor: C.border, borderWidth: 1, borderRadius: 14, padding: 12,
    marginVertical: 4, minHeight: 56,
  },
  checkbox: { color: C.goldBright, fontSize: 24 },
  pickCard: {
    backgroundColor: C.panel, borderColor: C.gold, borderWidth: 1,
    borderRadius: 22, padding: 14, gap: 8, marginTop: 14,
  },
  whyText: { color: C.goldBright, fontSize: 14, fontWeight: '700' },
  toast: {
    position: 'absolute', left: 16, right: 16, bottom: 28, backgroundColor: '#2A2114',
    borderColor: C.gold, borderWidth: 1, borderRadius: 16, padding: 14,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12,
  },
  toastText: { color: C.cream, fontSize: 14, flexShrink: 1 },
  toastUndo: { color: C.goldBright, fontSize: 15, fontWeight: '800', paddingHorizontal: 8 },
});
