// Pure-logic tests. Run: node tests/logic.test.mjs  (Node 22+ strips TS types)
import assert from 'node:assert';
import {
  parseDelimited, rowsToCandidates, classifyCandidates, mapStatus, mapFormat,
  googleSheetsCsvUrl, pickerPool, weightedPick, runtimeMinutes, plural, toCsv,
} from '../src/logic.ts';

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`ok - ${name}`); };

check('CSV parsing with quotes and commas', () => {
  const rows = parseDelimited('Name,Notes\n"Interstellar, again","Watch ""big"""\nDune,');
  assert.deepEqual(rows[1], ['Interstellar, again', 'Watch "big"']);
  assert.equal(rows.length, 3);
});

check('TSV detection', () => {
  const rows = parseDelimited('Name\tFormat\nNaruto\tAnime');
  assert.deepEqual(rows[1], ['Naruto', 'Anime']);
});

check('names-only sheet, no header', () => {
  const c = rowsToCandidates([['Interstellar'], ['Frieren'], ['']]);
  assert.equal(c.length, 2);
  assert.equal(c[0].title, 'Interstellar');
  assert.equal(c[0].format, null);
});

check('header mapping with optional columns', () => {
  const c = rowsToCandidates([
    ['Title', 'Type', 'Status', 'Rating', 'Genre'],
    ['Dune', 'Book', 'Reading', '9', 'Sci-Fi, Adventure'],
  ]);
  assert.equal(c[0].format, 'Book');
  assert.equal(c[0].rating, 9);
  assert.deepEqual(c[0].genres, ['Sci-Fi', 'Adventure']);
});

check('name column not first', () => {
  const c = rowsToCandidates([['Format', 'Name'], ['Game', 'Portal 2']]);
  assert.equal(c[0].title, 'Portal 2');
  assert.equal(c[0].format, 'Game');
});

check('duplicate classification', () => {
  const library = [{ title: 'Dune' }];
  const out = classifyCandidates(
    [{ title: 'Dune' }, { title: 'dune ' }, { title: 'Frieren' }, { title: 'Frieren' }],
    library,
  );
  assert.deepEqual(out.map((r) => r.state),
    ['in-library', 'duplicate-in-sheet', 'new', 'duplicate-in-sheet']);
});

check('status mapping is format-aware', () => {
  assert.equal(mapStatus('watching', 'Book'), 'Reading');
  assert.equal(mapStatus('in progress', 'Game'), 'Playing');
  assert.equal(mapStatus('finished', 'Movie'), 'Completed');
  assert.equal(mapStatus('want to watch', 'Movie'), 'To Watch');
  assert.equal(mapStatus('', 'Manga'), 'To Read');
});

check('format mapping', () => {
  assert.equal(mapFormat('TV Series'), 'Series');
  assert.equal(mapFormat('graphic novel'), 'Manga');
  assert.equal(mapFormat(''), null);
});

check('Google Sheets link to CSV export URL', () => {
  assert.equal(
    googleSheetsCsvUrl('https://docs.google.com/spreadsheets/d/ABC-123_x/edit#gid=42'),
    'https://docs.google.com/spreadsheets/d/ABC-123_x/export?format=csv&gid=42',
  );
  assert.equal(googleSheetsCsvUrl('https://example.com/nope'), null);
});

check('runtime parsing', () => {
  assert.equal(runtimeMinutes('2h 28m'), 148);
  assert.equal(runtimeMinutes('24 min episodes'), 24);
  assert.equal(runtimeMinutes(''), null);
});

check('picker pool filters', () => {
  const lib = [
    { id: '1', title: 'A', format: 'Movie', status: 'To Watch', genres: ['Action'], runtime: '2h 0m', communityRating: 8 },
    { id: '2', title: 'B', format: 'Movie', status: 'Completed', genres: ['Action'], runtime: '1h 0m', communityRating: 9 },
    { id: '3', title: 'C', format: 'Anime', status: 'To Watch', genres: ['Drama'], runtime: '24 min', communityRating: 7 },
  ];
  const pool = pickerPool(lib,
    { format: 'Any', genre: 'Any', maxMinutes: 60, minRating: 0, includeInProgress: false },
    new Set());
  assert.deepEqual(pool.map((i) => i.id), ['3']);
});

check('weighted pick is deterministic with seeded rand', () => {
  const pool = [
    { id: 'a', title: 'A', favourite: false, dateAdded: new Date().toISOString() },
    { id: 'b', title: 'B', favourite: true, communityRating: 9, dateAdded: new Date().toISOString() },
  ];
  assert.equal(weightedPick(pool, () => 0, Date.now()).id, 'a');
  assert.equal(weightedPick(pool, () => 0.999, Date.now()).id, 'b');
  assert.equal(weightedPick([], () => 0.5, Date.now()), null);
});

check('pluralisation', () => {
  assert.equal(plural(1, 'title'), '1 title');
  assert.equal(plural(4, 'title'), '4 titles');
});

check('CSV export escapes values', () => {
  const csv = toCsv([{
    title: 'Hello, World', format: 'Movie', status: 'To Watch', genres: [], platform: '',
    creator: '', runtime: '', progress: '', tags: [], synopsis: '', notes: '',
    posterUrl: '', favourite: false, dateAdded: '2026-12-18T00:00:00Z',
  }]);
  assert.ok(csv.includes('"Hello, World"'));
});

console.log(`\n${passed} tests passed`);
