// Traducción entre las filas de SQLite y el modelo de dominio.
//
// SQLite devuelve `null` en las columnas vacías, pero los tipos de la app (y el
// formato de las copias) usan `undefined`, que `JSON.stringify` elimina. Pasar
// de uno a otro explícitamente es lo que mantiene los ficheros de copia con la
// misma forma exacta que los que genera la web.
import { SCHEMA_VERSION } from './version'
import type {
  items,
  episodes,
  pastWatches,
  people,
  settings,
  ItemRow,
  EpisodeRow,
  PastWatchRow,
  PersonRow,
  SettingsRow,
} from './schema'
import type { Item, ItemProvider, Episode, PastWatch, Person, Settings } from '../types'

type ItemInsert = typeof items.$inferInsert
type EpisodeInsert = typeof episodes.$inferInsert
type PastWatchInsert = typeof pastWatches.$inferInsert
type PersonInsert = typeof people.$inferInsert
type SettingsInsert = typeof settings.$inferInsert

/** null → undefined */
const u = <T>(v: T | null): T | undefined => (v === null ? undefined : v)
/** undefined → null */
const n = <T>(v: T | undefined): T | null => (v === undefined ? null : v)

/**
 * JSON de una columna de texto. Si está corrupto se da por vacío: es una caché
 * o una preferencia, y no merece la pena que una fila rara tumbe la biblioteca.
 */
function parseJson<T>(v: string | null): T | undefined {
  if (v === null) return undefined
  try {
    return JSON.parse(v) as T
  } catch {
    return undefined
  }
}
const toJson = (v: unknown): string | null => (v === undefined ? null : JSON.stringify(v))

export function rowToItem(r: ItemRow): Item {
  return {
    id: r.id,
    type: r.type,
    source: r.source,
    sourceId: u(r.sourceId),
    title: r.title,
    poster: u(r.poster),
    overview: u(r.overview),
    year: u(r.year),
    runtime: u(r.runtime),
    author: u(r.author),
    totalPages: u(r.totalPages),
    currentPage: u(r.currentPage),
    currentChapter: u(r.currentChapter),
    totalChapters: u(r.totalChapters),
    readUrl: u(r.readUrl),
    status: r.status,
    rating: r.rating,
    askMarkPrevious: u(r.askMarkPrevious),
    addedAt: r.addedAt,
    startedAt: u(r.startedAt),
    completedAt: u(r.completedAt),
    providers: parseJson<ItemProvider[]>(r.providers),
    providersCheckedAt: u(r.providersCheckedAt),
  }
}

export function itemToRow(i: Item): ItemInsert {
  return {
    id: i.id,
    type: i.type,
    source: i.source,
    sourceId: n(i.sourceId),
    title: i.title,
    poster: n(i.poster),
    overview: n(i.overview),
    year: n(i.year),
    runtime: n(i.runtime),
    author: n(i.author),
    totalPages: n(i.totalPages),
    currentPage: n(i.currentPage),
    currentChapter: n(i.currentChapter),
    totalChapters: n(i.totalChapters),
    readUrl: n(i.readUrl),
    status: i.status,
    rating: i.rating ?? 0,
    askMarkPrevious: n(i.askMarkPrevious),
    addedAt: i.addedAt,
    startedAt: n(i.startedAt),
    completedAt: n(i.completedAt),
    providers: toJson(i.providers),
    providersCheckedAt: n(i.providersCheckedAt),
  }
}

export function rowToEpisode(r: EpisodeRow): Episode {
  return {
    id: r.id,
    itemId: r.itemId,
    season: r.season,
    episode: r.episode,
    title: u(r.title),
    airDate: u(r.airDate),
    runtime: u(r.runtime),
    still: u(r.still),
    watched: r.watched,
    watchedAt: u(r.watchedAt),
  }
}

export function episodeToRow(e: Episode): EpisodeInsert {
  return {
    id: e.id,
    itemId: e.itemId,
    season: e.season,
    episode: e.episode,
    title: n(e.title),
    airDate: n(e.airDate),
    runtime: n(e.runtime),
    still: n(e.still),
    watched: !!e.watched,
    watchedAt: n(e.watchedAt),
  }
}

export function rowToPastWatch(r: PastWatchRow): PastWatch {
  return {
    id: r.id,
    itemId: r.itemId,
    episodeId: r.episodeId,
    round: r.round,
    watchedAt: u(r.watchedAt),
  }
}

export function pastWatchToRow(w: PastWatch): PastWatchInsert {
  return {
    id: w.id,
    itemId: w.itemId,
    episodeId: w.episodeId,
    round: w.round,
    watchedAt: n(w.watchedAt),
  }
}

export function rowToPerson(r: PersonRow): Person {
  return {
    id: r.id,
    tmdbId: r.tmdbId,
    name: r.name,
    photo: u(r.photo),
    addedAt: r.addedAt,
  }
}

export function personToRow(p: Person): PersonInsert {
  return {
    id: p.id,
    tmdbId: p.tmdbId,
    name: p.name,
    photo: n(p.photo),
    addedAt: p.addedAt,
  }
}

export function rowToSettings(r: SettingsRow): Settings {
  return {
    id: 'app',
    tmdbApiKey: r.tmdbApiKey,
    googleBooksApiKey: u(r.googleBooksApiKey),
    theme: r.theme,
    lastBackup: r.lastBackup,
    onboardedAt: u(r.onboardedAt),
    nextcloudUrl: u(r.nextcloudUrl),
    nextcloudUser: u(r.nextcloudUser),
    nextcloudPassword: u(r.nextcloudPassword),
    nextcloudFolder: u(r.nextcloudFolder),
    autoBackup: u(r.autoBackup),
    lastAutoBackupAt: u(r.lastAutoBackupAt),
    myPlatforms: parseJson<string[]>(r.myPlatforms),
    countFree: u(r.countFree),
    schemaVersion: r.schemaVersion,
  }
}

export function settingsToRow(s: Settings): SettingsInsert {
  return {
    id: 'app',
    tmdbApiKey: s.tmdbApiKey,
    googleBooksApiKey: n(s.googleBooksApiKey),
    theme: s.theme,
    lastBackup: s.lastBackup,
    onboardedAt: n(s.onboardedAt),
    nextcloudUrl: n(s.nextcloudUrl),
    nextcloudUser: n(s.nextcloudUser),
    nextcloudPassword: n(s.nextcloudPassword),
    nextcloudFolder: n(s.nextcloudFolder),
    autoBackup: n(s.autoBackup),
    lastAutoBackupAt: n(s.lastAutoBackupAt),
    myPlatforms: toJson(s.myPlatforms),
    countFree: n(s.countFree),
    schemaVersion: s.schemaVersion ?? SCHEMA_VERSION,
  }
}
