// «Mis plataformas»: qué series puedes ver con lo que tienes y cuáles no.
//
// Sin imports nativos, igual que `settings.ts`: así se prueba en `verify/`.
import { eq } from 'drizzle-orm'
import { getDb } from './dbRef'
import { items as itemsTable } from './schema'
import { getWatchProviders, type WatchProviders } from './tmdb'
import type { Item, ItemProvider, Settings } from '../types'

export interface Platform {
  key: string
  label: string
  /**
   * Nombres de TMDB ya normalizados (ver `normName`) que cuentan como esta
   * plataforma. TMDB lista cada variante como un proveedor distinto («Netflix»,
   * «Netflix basic with Ads»…), y además cambia los nombres de vez en cuando.
   */
  aliases: string[]
}

/** Las de pago que hay en España. Lo gratuito va aparte, con `countFree`. */
export const PLATFORMS: readonly Platform[] = [
  { key: 'netflix', label: 'Netflix', aliases: ['netflix'] },
  // «Amazon Video» a secas es el videoclub (alquiler/compra), no Prime: no se incluye.
  { key: 'prime', label: 'Prime Video', aliases: ['amazonprimevideo', 'primevideo'] },
  { key: 'disney', label: 'Disney+', aliases: ['disneyplus'] },
  { key: 'max', label: 'HBO Max', aliases: ['hbomax', 'max'] },
  { key: 'movistar', label: 'Movistar Plus+', aliases: ['movistarplus'] },
  { key: 'filmin', label: 'Filmin', aliases: ['filmin'] },
  { key: 'apple', label: 'Apple TV+', aliases: ['appletvplus', 'appletv'] },
  { key: 'skyshowtime', label: 'SkyShowtime', aliases: ['skyshowtime'] },
  { key: 'crunchyroll', label: 'Crunchyroll', aliases: ['crunchyroll'] },
  { key: 'atresplayer', label: 'Atresplayer', aliases: ['atresplayer', 'atresplayerpremium'] },
]

/** Cada cuánto se vuelve a preguntar a TMDB por una misma serie. */
export const RECHECK_MS = 12 * 60 * 60 * 1000

/**
 * Nombre de TMDB reducido a letras y números, sin la coletilla de anuncios:
 * «Disney Plus» y «Disney+» acaban igual, y «Netflix Standard with Ads» se
 * queda en «netflix».
 */
export function normName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s*(standard|basic|premium)?\s*with ads.*$/, '')
    // «Movistar Plus+» trae las dos cosas: sin esto quedaría en «plusplus».
    .replace(/\s*plus\s*\+|\+/g, 'plus')
    .replace(/[^a-z0-9]/g, '')
}

/** Qué plataforma de `PLATFORMS` es este proveedor de TMDB, si es alguna. */
export function matchPlatform(providerName: string): Platform | undefined {
  const name = normName(providerName)
  return PLATFORMS.find((p) => p.aliases.includes(name))
}

/** Lo que interesa guardar de la respuesta de TMDB: alquiler y compra no cuentan. */
export function toItemProviders(wp: WatchProviders): ItemProvider[] {
  const out = new Map<string, ItemProvider>()
  for (const p of wp.providers) {
    if (p.type !== 'flatrate' && p.type !== 'free' && p.type !== 'ads') continue
    if (!out.has(p.name)) out.set(p.name, { name: p.name, type: p.type })
  }
  return [...out.values()]
}

/** Si la función está encendida: sin plataformas marcadas no se separa nada. */
export function platformsOn(settings: Settings): boolean {
  return (settings.myPlatforms?.length ?? 0) > 0
}

/**
 * Dónde puedes ver un título con lo que tienes.
 *
 * - `undefined`: no se sabe (función apagada, o aún no se ha mirado). Se trata
 *   como «disponible»: esconder una serie solo porque falta el dato sería peor.
 * - `null`: se ha mirado y no está en tus plataformas.
 * - texto: dónde está, para enseñarlo («Netflix», «RTVE Play (gratis)»).
 *
 * Primero tus plataformas de pago y luego lo gratuito: si está en las dos,
 * lo normal es verla donde ya pagas.
 */
export function whereCanIWatch(
  providers: ItemProvider[] | undefined,
  settings: Settings,
): string | null | undefined {
  if (!platformsOn(settings) || providers === undefined) return undefined
  const mine = new Set(settings.myPlatforms)
  for (const p of providers) {
    if (p.type !== 'flatrate') continue
    const platform = matchPlatform(p.name)
    if (platform && mine.has(platform.key)) return platform.label
  }
  if (settings.countFree) {
    const free = providers.find((p) => p.type === 'free' || p.type === 'ads')
    if (free) return `${free.name} (gratis)`
  }
  return null
}

/**
 * Series de las que interesa saber si ya se pueden ver: las que estás viendo y
 * las pausadas, que es justo donde acaban las que no están en ningún sitio.
 */
export function seriesToCheck(items: Item[]): Item[] {
  return items.filter(
    (i) =>
      i.type === 'series' &&
      i.source === 'tmdb' &&
      !!i.sourceId &&
      (i.status === 'watching' || i.status === 'rewatching' || i.status === 'on_hold'),
  )
}

export async function saveProviders(
  itemId: string,
  providers: ItemProvider[],
  at = Date.now(),
): Promise<void> {
  await getDb()
    .update(itemsTable)
    .set({ providers: JSON.stringify(providers), providersCheckedAt: at })
    .where(eq(itemsTable.id, itemId))
}

export interface Arrival {
  item: Item
  /** Dónde ha aparecido, como lo da `whereCanIWatch`. */
  where: string
}

/**
 * Vuelve a preguntar dónde está cada serie que sigues y devuelve las que antes
 * no podías ver y ahora sí.
 *
 * Solo pregunta por las que llevan más de `RECHECK_MS` sin mirarse, así que
 * llamarla de más no cuesta nada. Como mucho 4 peticiones a la vez, por el
 * límite de TMDB, y las que fallen se dejan como estaban: un fallo de red no
 * debe hacer creer que una serie ha desaparecido de Netflix.
 *
 * Solo avisa de lo que pasa de «no» a «sí». La primera vez que se mira una
 * serie no hay «antes», y avisar de todas a la vez sería ruido.
 */
export async function refreshAvailability(
  items: Item[],
  settings: Settings,
  now = Date.now(),
  fetcher: (id: number, kind: 'tv') => Promise<WatchProviders> = getWatchProviders,
): Promise<Arrival[]> {
  if (!platformsOn(settings)) return []
  const due = seriesToCheck(items).filter(
    (i) => !i.providersCheckedAt || now - i.providersCheckedAt >= RECHECK_MS,
  )

  const arrivals: Arrival[] = []
  let index = 0
  const worker = async () => {
    while (index < due.length) {
      const item = due[index++]
      try {
        const providers = toItemProviders(await fetcher(Number(item.sourceId), 'tv'))
        const before = whereCanIWatch(item.providers, settings)
        const after = whereCanIWatch(providers, settings)
        await saveProviders(item.id, providers, now)
        if (before === null && after) arrivals.push({ item, where: after })
      } catch {
        // Ignorada a propósito: se reintenta la próxima vez.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, due.length) }, worker))
  return arrivals
}

/** El aviso para las series que acaban de llegar. Uno solo, aunque sean varias. */
export function arrivalsMessage(arrivals: Arrival[]): string | null {
  if (arrivals.length === 0) return null
  if (arrivals.length === 1) return `Ya está en ${arrivals[0].where}: ${arrivals[0].item.title}`
  return `${arrivals.length} series ya se pueden ver en tus plataformas`
}
