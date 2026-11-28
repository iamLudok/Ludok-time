/**
 * Verificación de la Fase 2: que las reglas de negocio portadas de la web
 * siguen comportándose igual.
 *
 * Ejecuta el `library.ts` real (el mismo que corre en el móvil) contra un
 * SQLite de escritorio, gracias a que la base de datos se pide por `dbRef`.
 * No toca TMDB: aquí se comprueban las reglas locales, que son las que tienen
 * la lógica sutil y las que romperían datos si se portaron mal.
 */
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { eq } from 'drizzle-orm'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rmSync } from 'node:fs'
import * as schema from '../src/lib/schema'
import { CREATE_SQL } from '../src/lib/schemaSql'
import { setDb, getDb } from '../src/lib/dbRef'
import type { LudokDb } from '../src/lib/backupCore'
import {
  items as itemsTable,
  episodes as episodesTable,
  pastWatches as pastWatchesTable,
} from '../src/lib/schema'
import { itemToRow, episodeToRow, rowToPastWatch, rowToItem } from '../src/lib/rows'
import {
  setEpisodeWatched,
  setEpisodeWatchedAt,
  markWatchedUpTo,
  setSeasonWatched,
  orderedEpisodes,
  setStatus,
  setRating,
  updateItem,
  deleteItem,
  addBook,
  addManualBook,
  setBookProgress,
  bookPercent,
  statusLabel,
  countPreviousUnwatched,
  dropUnairedEpisodes,
  announcedSeasons,
  stopAskingMarkPrevious,
  epLabel,
  startRewatch,
  undoRewatch,
  summarizeRounds,
  pastByEpisode,
  rewatchMovie,
  undoMovieRewatch,
} from '../src/lib/library'
import { recomputeSeriesStatus } from '../src/lib/library/queries'
import {
  matchPlatform,
  toItemProviders,
  whereCanIWatch,
  refreshAvailability,
  arrivalsMessage,
  RECHECK_MS,
} from '../src/lib/availability'
import { DEFAULT_SETTINGS } from '../src/lib/backupCore'
import { getSettings, updateSettings } from '../src/lib/settings'
import type { WatchProviders } from '../src/lib/tmdb'
import type { TmdbSeason } from '../src/lib/tmdb'
import {
  listFavourites,
  isFavourite,
  addFavourite,
  removeFavourite,
  toggleFavourite,
} from '../src/lib/people'
import type { Item, Episode } from '../src/types'

let failures = 0
function check(label: string, ok: boolean, detail = '') {
  console.log(`${ok ? '  ok  ' : ' FALLO'} ${label}${detail ? ': ' + detail : ''}`)
  if (!ok) failures++
}
function eq_<T>(label: string, actual: T, expected: T) {
  check(label, actual === expected, actual === expected ? '' : `esperado ${expected}, salió ${actual}`)
}

const tempFiles: string[] = []
let seq = 0
async function useFreshDb(): Promise<void> {
  const path = join(tmpdir(), `ludok-lib-${process.pid}-${seq++}.db`)
  rmSync(path, { force: true })
  tempFiles.push(path)
  const client = createClient({ url: `file:${path}` })
  await client.executeMultiple(CREATE_SQL)
  setDb(drizzle(client, { schema }) as unknown as LudokDb)
}
function cleanup() {
  for (const f of tempFiles) for (const s of ['', '-wal', '-shm']) rmSync(f + s, { force: true })
}

/** Crea una serie con N episodios sin marcar, sin pasar por TMDB. */
async function seedSeries(episodeCount = 5, seasons = 1): Promise<string> {
  const itemId = 'serie-test'
  const item: Item = {
    id: itemId,
    type: 'series',
    source: 'tmdb',
    sourceId: '999',
    title: 'Serie de prueba',
    status: 'plan',
    rating: 0,
    addedAt: 1700000000000,
  }
  await getDb().insert(itemsTable).values(itemToRow(item))
  const eps: Episode[] = []
  for (let s = 1; s <= seasons; s++) {
    for (let e = 1; e <= episodeCount; e++) {
      eps.push({
        id: `ep-s${s}e${e}`,
        itemId,
        season: s,
        episode: e,
        title: `S${s}E${e}`,
        watched: false,
      })
    }
  }
  await getDb().insert(episodesTable).values(eps.map(episodeToRow))
  return itemId
}

async function readItem(id: string): Promise<Item | undefined> {
  const rows = await getDb().select().from(itemsTable).where(eq(itemsTable.id, id)).limit(1)
  return rows[0] as unknown as Item | undefined
}
/** Como `readItem`, pero pasando por `rowToItem`: hace falta para los campos en JSON. */
async function readFullItem(id: string): Promise<Item | undefined> {
  const rows = await getDb().select().from(itemsTable).where(eq(itemsTable.id, id)).limit(1)
  return rows[0] ? rowToItem(rows[0]) : undefined
}
async function readEp(id: string) {
  const rows = await getDb().select().from(episodesTable).where(eq(episodesTable.id, id)).limit(1)
  return rows[0]
}

async function main() {
  console.log('\n=== 1. Marcar un episodio pone la serie en "viendo" ===')
  await useFreshDb()
  let itemId = await seedSeries(5)
  await setEpisodeWatched('ep-s1e1', true)
  let item = await readItem(itemId)
  eq_('estado pasa a watching', item?.status, 'watching')
  check('se guarda startedAt', !!item?.startedAt)
  check('todavía sin completedAt', !item?.completedAt)
  const ep1 = await readEp('ep-s1e1')
  eq_('el episodio queda visto', ep1?.watched, true)
  check('con fecha de visto', !!ep1?.watchedAt)

  console.log('\n=== 2. Desmarcar el último vuelve a "pendiente" ===')
  await setEpisodeWatched('ep-s1e1', false)
  item = await readItem(itemId)
  eq_('vuelve a plan', item?.status, 'plan')
  const ep1b = await readEp('ep-s1e1')
  eq_('sin marca', ep1b?.watched, false)
  eq_('y sin fecha', ep1b?.watchedAt, null)

  console.log('\n=== 3. Marcarlos todos completa la serie ===')
  for (let e = 1; e <= 5; e++) await setEpisodeWatched(`ep-s1e${e}`, true)
  item = await readItem(itemId)
  eq_('estado completed', item?.status, 'completed')
  check('con completedAt', !!item?.completedAt)
  const firstCompletedAt = item?.completedAt

  console.log('\n=== 4. LA REGLA CLAVE: no se pisa la fecha de completada ===')
  // Este es el fallo que ya se había arreglado en la web: desmarcar un episodio
  // por error y volver a marcarlo NO debe hacer parecer que la terminaste hoy.
  await new Promise((r) => setTimeout(r, 5))
  await setEpisodeWatched('ep-s1e3', false)
  await setEpisodeWatched('ep-s1e3', true)
  item = await readItem(itemId)
  eq_('completedAt intacta tras desmarcar y remarcar', item?.completedAt, firstCompletedAt)
  eq_('y sigue completada', item?.status, 'completed')

  console.log('\n=== 5. "hasta aquí" marca este y los anteriores ===')
  await useFreshDb()
  itemId = await seedSeries(5)
  await markWatchedUpTo(itemId, 'ep-s1e3')
  const eps = await orderedEpisodes(itemId)
  eq_('vistos 1..3', eps.filter((e) => e.watched).length, 3)
  check(
    'y son justo los tres primeros',
    eps.slice(0, 3).every((e) => e.watched) && eps.slice(3).every((e) => !e.watched),
  )
  item = await readItem(itemId)
  eq_('la serie queda viendo', item?.status, 'watching')

  console.log('\n=== 6. Marcar y desmarcar una temporada entera ===')
  await useFreshDb()
  itemId = await seedSeries(4, 2) // 2 temporadas de 4
  let all = await orderedEpisodes(itemId)
  const season1 = all.filter((e) => e.season === 1)
  await setSeasonWatched(itemId, season1, true)
  all = await orderedEpisodes(itemId)
  eq_('4 vistos de la T1', all.filter((e) => e.watched).length, 4)
  check('la T2 sigue sin tocar', all.filter((e) => e.season === 2).every((e) => !e.watched))
  await setSeasonWatched(itemId, season1, false)
  all = await orderedEpisodes(itemId)
  eq_('desmarcada entera', all.filter((e) => e.watched).length, 0)
  check('y sin fechas colgando', all.every((e) => !e.watchedAt))

  console.log('\n=== 7. Editar y borrar la fecha de visto a mano ===')
  await useFreshDb()
  itemId = await seedSeries(2)
  await setEpisodeWatched('ep-s1e1', true)
  await setEpisodeWatchedAt('ep-s1e1', 1234567890000)
  eq_('fecha puesta a mano', (await readEp('ep-s1e1'))?.watchedAt, 1234567890000)
  await setEpisodeWatchedAt('ep-s1e1', undefined)
  eq_('fecha borrada', (await readEp('ep-s1e1'))?.watchedAt, null)
  eq_('pero sigue contando como visto', (await readEp('ep-s1e1'))?.watched, true)

  console.log('\n=== 8. updateItem: undefined vacía el campo ===')
  await updateItem(itemId, { rating: 7 })
  eq_('nota guardada', (await readItem(itemId))?.rating, 7)
  await updateItem(itemId, { completedAt: 111 })
  eq_('completedAt puesta', (await readItem(itemId))?.completedAt, 111)
  await updateItem(itemId, { completedAt: undefined })
  eq_('completedAt vaciada con undefined', (await readItem(itemId))?.completedAt, null)
  await setRating(itemId, 10)
  eq_('setRating funciona', (await readItem(itemId))?.rating, 10)

  console.log('\n=== 9. setStatus respeta las fechas que ya había ===')
  await useFreshDb()
  const bookId = await addManualBook({ title: 'Berserk 1', author: 'Miura', pages: 224 })
  await updateItem(bookId, { completedAt: 555 })
  await setStatus(bookId, 'completed')
  eq_('no pisa una completedAt previa', (await readItem(bookId))?.completedAt, 555)
  await setStatus(bookId, 'watching')
  check('pone startedAt al empezar', !!(await readItem(bookId))?.startedAt)

  console.log('\n=== 10. Progreso de libros ===')
  await useFreshDb()
  const b = await addManualBook({ title: 'Un libro', pages: 200 })
  await setBookProgress(b, 0)
  eq_('página 0 → pendiente', (await readItem(b))?.status, 'plan')
  await setBookProgress(b, 100)
  eq_('a medias → leyendo', (await readItem(b))?.status, 'watching')
  eq_('página guardada', (await readItem(b))?.currentPage, 100)
  eq_('50%', bookPercent((await readItem(b)) as Item), 50)
  await setBookProgress(b, 500) // más que el total
  eq_('no pasa del total', (await readItem(b))?.currentPage, 200)
  eq_('y queda leído', (await readItem(b))?.status, 'completed')
  eq_('100%', bookPercent((await readItem(b)) as Item), 100)

  console.log('\n=== 11. No se duplican libros de la misma fuente ===')
  await useFreshDb()
  const book = {
    key: 'OL123W',
    source: 'openlibrary' as const,
    title: 'Dune',
    author: 'Herbert',
    pages: 600,
  }
  const id1 = await addBook(book)
  const id2 = await addBook(book)
  eq_('el mismo libro devuelve el mismo id', id1, id2)
  const count = (await getDb().select().from(itemsTable)).length
  eq_('solo una fila', count, 1)
  // Misma clave pero otra fuente: es otro libro distinto.
  const id3 = await addBook({ ...book, source: 'googlebooks' })
  check('otra fuente es otro libro', id3 !== id1)
  eq_('ahora dos filas', (await getDb().select().from(itemsTable)).length, 2)

  console.log('\n=== 12. Borrar arrastra los episodios ===')
  await useFreshDb()
  itemId = await seedSeries(5)
  const otroId = await addManualBook({ title: 'Un libro aparte' })
  eq_('5 episodios antes', (await getDb().select().from(episodesTable)).length, 5)
  await deleteItem(itemId)
  eq_('la serie desaparece', (await readItem(itemId)) ?? null, null)
  eq_('y sus episodios también', (await getDb().select().from(episodesTable)).length, 0)
  eq_('el otro título sigue ahí', (await getDb().select().from(itemsTable)).length, 1)
  check('y es el que debe ser', !!(await readItem(otroId)))

  console.log('\n=== 13. Ofrecer marcar los episodios anteriores ===')
  await useFreshDb()
  itemId = await seedSeries(10)
  let eps10 = await orderedEpisodes(itemId)
  eq_('marcando el 1º no hay anteriores', countPreviousUnwatched(eps10, 'ep-s1e1'), 0)
  eq_('marcando el 6º quedan 5 detrás', countPreviousUnwatched(eps10, 'ep-s1e6'), 5)
  // Con algunos ya vistos solo cuentan los que faltan de verdad.
  await setEpisodeWatched('ep-s1e1', true)
  await setEpisodeWatched('ep-s1e2', true)
  eps10 = await orderedEpisodes(itemId)
  eq_('ya vistos 2, quedan 3 detrás del 6º', countPreviousUnwatched(eps10, 'ep-s1e6'), 3)
  eq_('detrás del 3º solo queda 0', countPreviousUnwatched(eps10, 'ep-s1e3'), 0)
  check('un id que no existe no rompe', countPreviousUnwatched(eps10, 'nope') === 0)
  // Decir «sí» equivale a marcar hasta ahí.
  await markWatchedUpTo(itemId, 'ep-s1e6')
  eps10 = await orderedEpisodes(itemId)
  eq_('tras decir que sí, 6 vistos', eps10.filter((e) => e.watched).length, 6)

  console.log('\n=== 14. «No preguntar en esta serie» se recuerda ===')
  check('por defecto se pregunta', (await readItem(itemId))?.askMarkPrevious !== false)
  await stopAskingMarkPrevious(itemId)
  eq_('deja de preguntarse', (await readItem(itemId))?.askMarkPrevious, false)
  // Y es por serie, no global:
  const otra = await addManualBook({ title: 'Otro título' })
  check('otro título no queda afectado', (await readItem(otra))?.askMarkPrevious !== false)

  console.log('\n=== 15. Episodios sin emitir ===')
  // TMDB devuelve las temporadas completas, con los capítulos futuros dentro.
  // Guardarlos ensuciaba la lista y dejaba el progreso clavado en 24/25.
  await useFreshDb()
  itemId = await seedSeries(3)
  const ayer = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
  const manana = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
  const lejos = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)
  await getDb()
    .update(episodesTable)
    .set({ airDate: ayer })
    .where(eq(episodesTable.id, 'ep-s1e1'))
  await getDb()
    .update(episodesTable)
    .set({ airDate: manana })
    .where(eq(episodesTable.id, 'ep-s1e2'))
  await getDb()
    .update(episodesTable)
    .set({ airDate: lejos })
    .where(eq(episodesTable.id, 'ep-s1e3'))

  eq_('quitados los 2 que no han salido', await dropUnairedEpisodes(itemId), 2)
  let quedan = await orderedEpisodes(itemId)
  eq_('queda solo el emitido', quedan.length, 1)
  eq_('y es el correcto', quedan[0]?.id, 'ep-s1e1')

  // Un episodio marcado como visto NO se toca aunque su fecha diga que no ha
  // salido: la marca del usuario manda sobre una fecha equivocada de TMDB.
  await useFreshDb()
  itemId = await seedSeries(2)
  await getDb().update(episodesTable).set({ airDate: manana }).where(eq(episodesTable.id, 'ep-s1e1'))
  await getDb().update(episodesTable).set({ airDate: manana }).where(eq(episodesTable.id, 'ep-s1e2'))
  await setEpisodeWatched('ep-s1e1', true)
  eq_('solo quita el que no está visto', await dropUnairedEpisodes(itemId), 1)
  quedan = await orderedEpisodes(itemId)
  eq_('el visto sobrevive', quedan.length, 1)
  eq_('y sigue marcado', quedan[0]?.watched, true)
  // Al quedarse sin pendientes, la serie pasa a completada.
  eq_('la serie queda completada', (await readItem(itemId))?.status, 'completed')

  // Sin fecha se da por emitido: series antiguas sin fecha en TMDB.
  await useFreshDb()
  itemId = await seedSeries(2)
  eq_('los que no tienen fecha no se tocan', await dropUnairedEpisodes(itemId), 0)
  eq_('siguen los 2', (await orderedEpisodes(itemId)).length, 2)

  console.log('\n=== 16. Actores favoritos ===')
  await useFreshDb()
  const gillian = { tmdbId: 12214, name: 'Gillian Anderson', photo: 'https://x/g.jpg' }
  const emma = { tmdbId: 2201315, name: 'Emma Mackey' }

  check('al principio no hay ninguno', (await listFavourites()).length === 0)
  check('y no es favorito', !(await isFavourite(gillian.tmdbId)))

  await addFavourite(gillian)
  check('tras marcarlo, sí lo es', await isFavourite(gillian.tmdbId))
  eq_('y hay uno', (await listFavourites()).length, 1)

  // El mismo actor dos veces no se duplica: el índice va por su id de TMDB.
  const primera = await addFavourite(gillian)
  const segunda = await addFavourite(gillian)
  eq_('marcarlo dos veces devuelve el mismo', primera, segunda)
  eq_('y sigue habiendo uno', (await listFavourites()).length, 1)

  // Se ordenan por fecha de alta: sin esta pausa, los dos podían caer en el
  // mismo milisegundo y el orden salía al azar (fallaba una de cada pocas veces).
  await new Promise((r) => setTimeout(r, 5))
  await addFavourite(emma)
  eq_('dos favoritos', (await listFavourites()).length, 2)
  // El último marcado va primero.
  eq_('el último marcado, arriba', (await listFavourites())[0]?.name, 'Emma Mackey')
  // Sin foto se guarda vacío, no como texto vacío.
  eq_('sin foto queda a null', (await listFavourites())[0]?.photo, undefined)

  eq_('desmarcar devuelve false', await toggleFavourite(gillian), false)
  check('y deja de serlo', !(await isFavourite(gillian.tmdbId)))
  eq_('queda el otro', (await listFavourites()).length, 1)
  eq_('marcar de nuevo devuelve true', await toggleFavourite(gillian), true)
  eq_('y vuelven a ser dos', (await listFavourites()).length, 2)

  await removeFavourite(emma.tmdbId)
  eq_('quitar uno deja el otro', (await listFavourites()).length, 1)
  check('quitar uno que no está no rompe', ((await removeFavourite(999999)), true))

  console.log('\n=== 17. Temporadas anunciadas de verdad ===')
  // Bug real: "Nadie quiere esto" muestra una T3 en TMDB con 10 episodios
  // "plantilla" (Episodio 1, Episodio 2…), sin foto y sin fecha: la temporada
  // se renovó pero no hay nada grabado todavía. La señal fiable es la fecha DE
  // LA TEMPORADA, no la de cada episodio.
  const temporadaSeason = (n: number, airDate?: string): TmdbSeason => ({
    seasonNumber: n,
    episodeCount: 10,
    name: `Temporada ${n}`,
    airDate,
  })
  const nadieQuiereEsto = [
    temporadaSeason(1, '2024-09-26'),
    temporadaSeason(2, '2025-10-23'),
    temporadaSeason(3, undefined), // la "plantilla": TMDB no le ha puesto fecha
  ]
  const anunciadas = announcedSeasons(nadieQuiereEsto)
  eq_('de las 3 temporadas, solo 2 están anunciadas', anunciadas.length, 2)
  check('la 1 y la 2 pasan', anunciadas.some((s) => s.seasonNumber === 1) && anunciadas.some((s) => s.seasonNumber === 2))
  check('la 3 (sin fecha) se queda fuera', !anunciadas.some((s) => s.seasonNumber === 3))

  // Wednesday T3: mismo caso, pero con 0 episodios en vez de 10 de relleno.
  // El filtro tiene que dar igual, porque mira la fecha, no cuántos episodios trae.
  const wednesday = [
    temporadaSeason(1, '2022-11-23'),
    temporadaSeason(2, '2025-08-06'),
    { seasonNumber: 3, episodeCount: 0, name: 'Temporada 3', airDate: undefined },
  ]
  eq_('da igual que la plantilla traiga 0 episodios', announcedSeasons(wednesday).length, 2)

  // The Bear T5: fecha futura pero YA decidida. Eso no es una plantilla, es
  // una temporada real con estreno programado. Cuenta como anunciada; que sus
  // episodios individuales aún no hayan salido ya lo filtra `hasAired` aparte.
  const theBear = [temporadaSeason(4, '2025-06-25'), temporadaSeason(5, '2026-06-25')]
  eq_('una fecha futura pero real SÍ cuenta como anunciada', announcedSeasons(theBear).length, 2)

  console.log('\n=== 17b. Verla otra vez guarda las fechas y empieza de cero ===')
  await useFreshDb()
  itemId = await seedSeries(3)
  await setEpisodeWatched('ep-s1e1', true)
  await setEpisodeWatchedAt('ep-s1e1', 1600000000000)
  await setEpisodeWatched('ep-s1e2', true)
  await setEpisodeWatchedAt('ep-s1e2', 1600100000000)
  await setEpisodeWatched('ep-s1e3', true)
  await setEpisodeWatchedAt('ep-s1e3', undefined)
  eq_('primero completada', (await readItem(itemId))?.status, 'completed')

  check('empieza el revisionado', await startRewatch(itemId))
  eq_('estado: viendo otra vez', (await readItem(itemId))?.status, 'rewatching')
  eq_('episodio desmarcado', (await readEp('ep-s1e1'))?.watched, false)
  eq_('y sin fecha', (await readEp('ep-s1e1'))?.watchedAt, null)
  let past = (await getDb().select().from(pastWatchesTable)).map(rowToPastWatch)
  eq_('tres marcas al historial', past.length, 3)
  eq_('con su fecha de la primera vez', past.find((w) => w.episodeId === 'ep-s1e1')?.watchedAt, 1600000000000)
  eq_('la que no tenía fecha sigue sin ella', past.find((w) => w.episodeId === 'ep-s1e3')?.watchedAt, undefined)
  check('todas del visionado 1', past.every((w) => w.round === 1))
  const rounds = summarizeRounds(past)
  eq_('un visionado resumido', rounds.length, 1)
  eq_('con 3 episodios', rounds[0]?.episodes, 3)
  eq_('desde la fecha más antigua', rounds[0]?.from, 1600000000000)
  eq_('hasta la más reciente', rounds[0]?.to, 1600100000000)

  // Sin nada marcado, un revisionado no vuelve a «pendiente».
  await setEpisodeWatched('ep-s1e1', true)
  await setEpisodeWatched('ep-s1e1', false)
  eq_('desmarcar no la saca de «viendo otra vez»', (await readItem(itemId))?.status, 'rewatching')
  await setEpisodeWatched('ep-s1e1', true)
  eq_('a medias sigue en «viendo otra vez»', (await readItem(itemId))?.status, 'rewatching')
  check('a medias NO se puede deshacer', !(await undoRewatch(itemId)))
  await setSeasonWatched(itemId, await orderedEpisodes(itemId), true)
  eq_('al terminarla vuelve a completada', (await readItem(itemId))?.status, 'completed')

  console.log('\n=== 17c. El segundo revisionado es el visionado 2 ===')
  check('empieza otro', await startRewatch(itemId))
  past = (await getDb().select().from(pastWatchesTable)).map(rowToPastWatch)
  eq_('seis marcas en total', past.length, 6)
  eq_('dos visionados', summarizeRounds(past).length, 2)
  eq_('cada episodio con sus dos fechas', pastByEpisode(past).get('ep-s1e1')?.length, 2)
  eq_('la primera, primero', pastByEpisode(past).get('ep-s1e1')?.[0].round, 1)

  console.log('\n=== 17d. Deshacer devuelve las marcas tal cual ===')
  check('se deshace', await undoRewatch(itemId))
  eq_('vuelve a completada', (await readItem(itemId))?.status, 'completed')
  eq_('episodio marcado otra vez', (await readEp('ep-s1e1'))?.watched, true)
  past = (await getDb().select().from(pastWatchesTable)).map(rowToPastWatch)
  eq_('el visionado 2 sale del historial', past.length, 3)
  check('y el 1 se queda', past.every((w) => w.round === 1))
  check('no se deshace dos veces', !(await undoRewatch(itemId)))

  console.log('\n=== 17e. Lo que no debe hacer ===')
  await useFreshDb()
  itemId = await seedSeries(3)
  check('sin nada visto no empieza', !(await startRewatch(itemId)))
  eq_('y el estado no se toca', (await readItem(itemId))?.status, 'plan')
  await setEpisodeWatched('ep-s1e1', true)
  await setStatus(itemId, 'rewatching')
  eq_('elegir el estado a mano también guarda y desmarca', (await readEp('ep-s1e1'))?.watched, false)
  eq_('y queda en «viendo otra vez»', (await readItem(itemId))?.status, 'rewatching')
  await deleteItem(itemId)
  eq_('borrar la serie borra su historial', (await getDb().select().from(pastWatchesTable)).length, 0)

  console.log('\n=== 17f. Películas: «la he vuelto a ver» ===')
  await useFreshDb()
  const peli: Item = {
    id: 'peli-test',
    type: 'movie',
    source: 'tmdb',
    sourceId: '603',
    title: 'Peli de prueba',
    status: 'plan',
    rating: 0,
    addedAt: 1700000000000,
  }
  await getDb().insert(itemsTable).values(itemToRow(peli))
  check('sin verla no se puede apuntar otra vez', !(await rewatchMovie(peli.id)))
  await setStatus(peli.id, 'completed')
  await updateItem(peli.id, { completedAt: 1600000000000 })
  check('vista, sí', await rewatchMovie(peli.id, 1700000000000))
  let peliRow = await readItem(peli.id)
  eq_('la fecha nueva es la de ahora', peliRow?.completedAt, 1700000000000)
  eq_('sigue vista', peliRow?.status, 'completed')
  past = (await getDb().select().from(pastWatchesTable)).map(rowToPastWatch)
  eq_('la vez anterior al historial', past.length, 1)
  eq_('con su fecha', past[0]?.watchedAt, 1600000000000)
  eq_('apuntando a la propia película', past[0]?.episodeId, peli.id)

  await rewatchMovie(peli.id, 1800000000000)
  past = (await getDb().select().from(pastWatchesTable)).map(rowToPastWatch)
  eq_('tercera vez: dos en el historial', past.length, 2)
  eq_('la segunda es el visionado 2', past.find((w) => w.watchedAt === 1700000000000)?.round, 2)

  check('deshacer la última', await undoMovieRewatch(peli.id))
  peliRow = await readItem(peli.id)
  eq_('vuelve la fecha anterior', peliRow?.completedAt, 1700000000000)
  past = (await getDb().select().from(pastWatchesTable)).map(rowToPastWatch)
  eq_('queda una en el historial', past.length, 1)
  eq_('la primera', past[0]?.round, 1)
  check('deshacer otra vez', await undoMovieRewatch(peli.id))
  eq_('y vuelve la de la primera vez', (await readItem(peli.id))?.completedAt, 1600000000000)
  check('sin historial ya no hay nada que deshacer', !(await undoMovieRewatch(peli.id)))

  // Sin fecha en su día, sin fecha en el historial (no inventa una).
  await updateItem(peli.id, { completedAt: undefined })
  await rewatchMovie(peli.id)
  past = (await getDb().select().from(pastWatchesTable)).map(rowToPastWatch)
  eq_('la vez sin fecha sigue sin fecha', past[0]?.watchedAt, undefined)
  await setStatus(peli.id, 'rewatching')
  eq_('en una peli «viendo otra vez» no hace nada', (await readItem(peli.id))?.status, 'completed')

  console.log('\n=== 18. Textos (los libros se leen, no se ven) ===')
  eq_('serie viendo otra vez', statusLabel('rewatching', 'series'), 'Viendo otra vez')
  eq_('libro leyendo', statusLabel('watching', 'book'), 'Leyendo')
  eq_('libro leído', statusLabel('completed', 'book'), 'Leído')
  eq_('serie viendo', statusLabel('watching', 'series'), 'Viendo')
  eq_('serie completada', statusLabel('completed'), 'Completado')
  eq_('etiqueta de episodio', epLabel({ season: 2, episode: 5, title: 'Hola' } as Episode), 'S2E5 · Hola')
  eq_('sin título', epLabel({ season: 2, episode: 5 } as Episode), 'S2E5')

  console.log('\n=== 19. Mis plataformas: qué cuenta como cada una ===')
  eq_('Netflix', matchPlatform('Netflix')?.key, 'netflix')
  eq_('Netflix con anuncios es Netflix', matchPlatform('Netflix Standard with Ads')?.key, 'netflix')
  eq_('Prime', matchPlatform('Amazon Prime Video')?.key, 'prime')
  eq_('Prime con anuncios', matchPlatform('Amazon Prime Video with Ads')?.key, 'prime')
  eq_('el videoclub de Amazon NO es Prime', matchPlatform('Amazon Video'), undefined)
  eq_('Disney Plus y Disney+ son lo mismo', matchPlatform('Disney+')?.key, 'disney')
  eq_('Movistar Plus+', matchPlatform('Movistar Plus+')?.key, 'movistar')
  eq_('una que no está en la lista', matchPlatform('RTVE Play'), undefined)

  const wp: WatchProviders = {
    providers: [
      { name: 'Netflix', logoUrl: '', type: 'flatrate' },
      { name: 'Netflix basic with Ads', logoUrl: '', type: 'flatrate' },
      { name: 'Apple TV', logoUrl: '', type: 'buy' },
      { name: 'RTVE Play', logoUrl: '', type: 'free' },
    ],
  }
  const saved = toItemProviders(wp)
  check('alquiler y compra no se guardan', !saved.some((p) => p.name === 'Apple TV'))
  eq_('se guardan suscripción y gratis', saved.length, 3)

  console.log('\n=== 20. ¿La puedo ver? ===')
  const off = { ...DEFAULT_SETTINGS }
  const mine = { ...DEFAULT_SETTINGS, myPlatforms: ['netflix', 'prime'] }
  const mineFree = { ...mine, countFree: true }
  const rtve = [{ name: 'RTVE Play', type: 'free' as const }]
  eq_('función apagada: no se sabe', whereCanIWatch(saved, off), undefined)
  eq_('sin mirar aún: no se sabe', whereCanIWatch(undefined, mine), undefined)
  eq_('está en Netflix', whereCanIWatch(saved, mine), 'Netflix')
  eq_('solo gratis y sin contar lo gratis: no', whereCanIWatch(rtve, mine), null)
  eq_('solo gratis y contándolo: sí', whereCanIWatch(rtve, mineFree), 'RTVE Play (gratis)')
  eq_('en ningún sitio', whereCanIWatch([], mineFree), null)
  eq_(
    'una plataforma que no tienes no cuenta',
    whereCanIWatch([{ name: 'Disney Plus', type: 'flatrate' }], mine),
    null,
  )
  eq_(
    'gratis con anuncios también es gratis',
    whereCanIWatch([{ name: 'Pluto TV', type: 'ads' }], mineFree),
    'Pluto TV (gratis)',
  )

  console.log('\n=== 21. Avisar cuando llega a tus plataformas ===')
  await useFreshDb()
  const now = 1_800_000_000_000
  const base: Item = {
    id: 'x',
    type: 'series',
    source: 'tmdb',
    sourceId: '1',
    title: 'X',
    status: 'on_hold',
    rating: 0,
    addedAt: 1,
  }
  const sinSitio: Item = { ...base, id: 'a', sourceId: '1', title: 'Sin sitio', providers: [], providersCheckedAt: now - RECHECK_MS }
  const nueva: Item = { ...base, id: 'b', sourceId: '2', title: 'Nunca mirada' }
  const reciente: Item = { ...base, id: 'c', sourceId: '3', title: 'Mirada hace nada', providers: [], providersCheckedAt: now - 1000 }
  const pelicula: Item = { ...base, id: 'd', type: 'movie', sourceId: '4', title: 'Peli' }
  const abandonada: Item = { ...base, id: 'e', sourceId: '5', status: 'dropped', title: 'Abandonada' }
  for (const i of [sinSitio, nueva, reciente, pelicula, abandonada]) {
    await getDb().insert(schema.items).values(itemToRow(i))
  }
  const asked: number[] = []
  const enNetflix = async (id: number): Promise<WatchProviders> => {
    asked.push(id)
    return { providers: [{ name: 'Netflix', logoUrl: '', type: 'flatrate' }] }
  }
  const llegadas = await refreshAvailability(
    [sinSitio, nueva, reciente, pelicula, abandonada],
    mine,
    now,
    enNetflix,
  )
  eq_('avisa solo de la que antes no estaba', llegadas.length, 1)
  eq_('y es esa', llegadas[0]?.item.id, 'a')
  eq_('dice dónde', llegadas[0]?.where, 'Netflix')
  check('no pregunta por la mirada hace nada', !asked.includes(3))
  check('ni por pelis ni abandonadas', !asked.includes(4) && !asked.includes(5))
  check('la nunca mirada sí se pregunta (pero sin aviso)', asked.includes(2))
  const guardada = await readFullItem('b')
  eq_('y queda guardado dónde está', guardada?.providers?.[0]?.name, 'Netflix')
  eq_('con la hora de la consulta', guardada?.providersCheckedAt, now)
  eq_('aviso de una', arrivalsMessage(llegadas), 'Ya está en Netflix: Sin sitio')
  eq_('sin llegadas no hay aviso', arrivalsMessage([]), null)

  const falla = async (): Promise<WatchProviders> => {
    throw new Error('sin red')
  }
  const antes = await readFullItem('a')
  await refreshAvailability([{ ...sinSitio }], mine, now + RECHECK_MS * 2, falla)
  const despues = await readFullItem('a')
  check('un fallo de red no borra lo que había', JSON.stringify(antes?.providers) === JSON.stringify(despues?.providers))
  eq_('con la función apagada no pregunta nada', (await refreshAvailability([sinSitio], off, now * 2, enNetflix)).length, 0)

  console.log('\n=== 22. Lo nuevo sobrevive a ir y volver por la base ===')
  const back = await readFullItem('a')
  check('providers es una lista', Array.isArray(back?.providers))
  await updateSettings({ myPlatforms: ['netflix'], countFree: true })
  const st = await getSettings()
  eq_('las plataformas se guardan', st.myPlatforms?.join(','), 'netflix')
  eq_('y lo gratuito', st.countFree, true)

  console.log('\n=== 23. Completada sin marcar nada: fecha del último visto, no hoy ===')
  await useFreshDb()
  const sid = await seedSeries(3)
  const eps3 = await getDb().select().from(episodesTable).where(eq(episodesTable.itemId, sid))
  // Dos vistos con fecha, y el tercero es el «fantasma» que se quita.
  const ordenados = eps3.sort((a, b) => a.episode - b.episode)
  await getDb().update(episodesTable).set({ watched: true, watchedAt: 1_700_000_000_000 }).where(eq(episodesTable.id, ordenados[0].id))
  await getDb().update(episodesTable).set({ watched: true, watchedAt: 1_700_500_000_000 }).where(eq(episodesTable.id, ordenados[1].id))
  await getDb().update(schema.items).set({ status: 'watching', completedAt: null }).where(eq(schema.items.id, sid))
  await getDb().delete(episodesTable).where(eq(episodesTable.id, ordenados[2].id))
  await recomputeSeriesStatus(sid)
  const completa = await readFullItem(sid)
  eq_('pasa a completada', completa?.status, 'completed')
  eq_('con la fecha del último episodio visto', completa?.completedAt, 1_700_500_000_000)

  console.log(
    failures === 0
      ? '\n✅ TODO CORRECTO: las reglas se comportan igual que en la web\n'
      : `\n❌ ${failures} COMPROBACIONES FALLIDAS\n`,
  )
  cleanup()
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error('\nEl test se rompió:', e)
  cleanup()
  process.exit(1)
})
