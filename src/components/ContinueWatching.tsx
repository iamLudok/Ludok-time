import { useState } from 'react'
import { View, StyleSheet, Pressable } from 'react-native'
import { useRouter } from 'expo-router'
import { setEpisodeWatched, epLabel } from '../lib/library'
import { whereCanIWatch } from '../lib/availability'
import { useSettings } from '../hooks/useSettings'
import { usePalette } from '../ui/ThemeProvider'
import { Txt } from '../ui/Text'
import { Poster } from '../ui/Poster'
import { Tick } from '../ui/Tick'
import { space } from '../ui/theme'
import type { Item, Episode } from '../types'

interface Row {
  item: Item
  next: Episode
  lastWatched: number
  left: number
}

/**
 * Series en «Viendo» con su próximo episodio, marcable ahí mismo sin entrar en
 * la ficha. Es lo primero de la Biblioteca porque es lo que se usa a diario.
 *
 * Con «Mis plataformas» puesto, las que no están en ninguna de tus plataformas
 * bajan a un apartado plegado: si no, se quedaban arriba semanas sin poder
 * verlas y tapaban las que sí.
 */
export function ContinueWatching({
  items,
  episodes,
}: {
  items: Item[]
  /** Los pasa la Biblioteca, que ya los tiene: así no se consulta dos veces. */
  episodes: Episode[]
}) {
  const palette = usePalette()
  const settings = useSettings()
  const [showUnavailable, setShowUnavailable] = useState(false)

  const rows = items
    .map((item) => {
      const mine = episodes.filter((e) => e.itemId === item.id)
      const next = [...mine]
        .sort((a, b) => a.season - b.season || a.episode - b.episode)
        .find((e) => !e.watched)
      // Lo último que marcaste de esta serie: es lo que decide el orden.
      const lastWatched = mine.reduce((max, e) => Math.max(max, e.watchedAt ?? 0), 0)
      const left = mine.filter((e) => !e.watched).length
      return next ? { item, next, lastWatched, left } : null
    })
    .filter((r): r is Row => r !== null)
    // La que acabas de ver, arriba. Sort estable: las que nunca has marcado
    // (lastWatched 0) se quedan al final en el orden en que ya venían.
    .sort((a, b) => b.lastWatched - a.lastWatched)

  if (rows.length === 0) return null

  // `undefined` (no se sabe) cuenta como disponible: ver `whereCanIWatch`.
  const unavailable = rows.filter((r) => whereCanIWatch(r.item.providers, settings) === null)
  const available = rows.filter((r) => !unavailable.includes(r))

  return (
    <View style={styles.wrap}>
      <Txt variant="label" tone="muted">
        Continuar viendo
      </Txt>
      {available.map((r) => (
        <SeriesRow key={r.item.id} row={r} />
      ))}

      {unavailable.length > 0 && (
        <>
          <Pressable
            onPress={() => setShowUnavailable((v) => !v)}
            accessibilityRole="button"
            accessibilityState={{ expanded: showUnavailable }}
            style={[styles.unavailableHead, { borderColor: palette.line }]}
            hitSlop={4}
          >
            <Txt variant="small" tone="muted" style={styles.chevron}>
              {showUnavailable ? '▾' : '▸'}
            </Txt>
            <Txt variant="small" tone="muted" style={{ flex: 1 }}>
              No están en tus plataformas
            </Txt>
            <Txt variant="data" tone="faint">
              {unavailable.length}
            </Txt>
          </Pressable>
          {showUnavailable &&
            unavailable.map((r) => <SeriesRow key={r.item.id} row={r} dimmed />)}
        </>
      )}
    </View>
  )
}

function SeriesRow({ row: { item, next, left }, dimmed = false }: { row: Row; dimmed?: boolean }) {
  const router = useRouter()
  const palette = usePalette()
  return (
    <View style={[styles.row, { borderColor: palette.line, opacity: dimmed ? 0.6 : 1 }]}>
      <Pressable onPress={() => router.push(`/series/${item.id}`)} style={styles.tap}>
        <Poster uri={item.poster} type={item.type} title={item.title} width={40} />
        <View style={styles.main}>
          <Txt variant="section" numberOfLines={1}>
            {item.title}
          </Txt>
          <View style={styles.sub}>
            <Txt variant="small" tone="muted" numberOfLines={1} style={styles.epLabel}>
              {epLabel(next)}
            </Txt>
            <Txt variant="small" tone="faint">
              · {left === 1 ? 'queda 1' : `quedan ${left}`}
            </Txt>
          </View>
        </View>
      </Pressable>
      <Tick
        on={false}
        onPress={() => setEpisodeWatched(next.id, true)}
        label={`Marcar visto ${epLabel(next)}`}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: space.sm, marginBottom: space.lg },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, minWidth: 0 },
  main: { flex: 1, minWidth: 0, gap: 2 },
  // El título del episodio es lo que se recorta si no cabe, no el «quedan N».
  sub: { flexDirection: 'row', gap: space.xs },
  epLabel: { flexShrink: 1 },
  unavailableHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  chevron: { width: 12 },
})
