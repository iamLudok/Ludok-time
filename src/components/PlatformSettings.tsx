import { Pressable, StyleSheet, View } from 'react-native'
import { useSettings } from '../hooks/useSettings'
import { updateSettings } from '../lib/settings'
import { PLATFORMS } from '../lib/availability'
import { usePalette } from '../ui/ThemeProvider'
import { Txt } from '../ui/Text'
import { radius, space } from '../ui/theme'

/**
 * «Mis plataformas»: con esto «Continuar viendo» separa las series que no
 * puedes ver y avisa cuando llegan. Sin ninguna marcada, la función está
 * apagada y todo se ve como siempre.
 */
export function PlatformSettings() {
  const palette = usePalette()
  const settings = useSettings()
  const mine = new Set(settings.myPlatforms ?? [])

  const toggle = (key: string) => {
    const next = new Set(mine)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    // En el orden de PLATFORMS y no en el de los toques: así el ajuste guardado
    // no cambia solo por marcar y desmarcar.
    updateSettings({ myPlatforms: PLATFORMS.map((p) => p.key).filter((k) => next.has(k)) })
  }

  return (
    <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.line }]}>
      <Txt variant="title">Mis plataformas</Txt>
      <Txt variant="small" tone="muted">
        Las series que no estén en ninguna de estas bajan a su propio apartado en «Continuar
        viendo», y te aviso cuando lleguen a alguna.
      </Txt>

      {/* Envuelve en varias filas en vez de deslizar como los filtros: aquí
          se marcan varias a la vez y tienen que verse todas. */}
      <View style={styles.wrap}>
        {PLATFORMS.map((p) => {
          const on = mine.has(p.key)
          return (
            <Pressable
              key={p.key}
              onPress={() => toggle(p.key)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              style={({ pressed }) => [
                styles.chip,
                {
                  backgroundColor: on ? palette.fg : 'transparent',
                  borderColor: on ? palette.fg : palette.line,
                  opacity: pressed ? 0.6 : 1,
                },
              ]}
            >
              <Txt
                variant="small"
                style={{ color: on ? palette.onFg : palette.muted, fontWeight: '600' }}
              >
                {p.label}
              </Txt>
            </Pressable>
          )
        })}
      </View>

      <Pressable
        onPress={() => updateSettings({ countFree: !settings.countFree })}
        accessibilityRole="switch"
        accessibilityState={{ checked: !!settings.countFree }}
        style={({ pressed }) => [
          styles.toggle,
          { borderColor: palette.line, opacity: pressed ? 0.6 : 1 },
        ]}
      >
        <View
          style={[
            styles.dot,
            {
              borderColor: settings.countFree ? palette.fg : palette.line,
              backgroundColor: settings.countFree ? palette.fg : 'transparent',
            },
          ]}
        />
        <View style={{ flex: 1 }}>
          <Txt variant="small" style={{ fontWeight: '600' }}>
            Contar también lo gratuito
          </Txt>
          <Txt variant="data" tone="faint">
            RTVE Play, Pluto TV, Atresplayer gratis…
          </Txt>
        </View>
      </Pressable>

      <Txt variant="small" tone="faint">
        Datos de JustWatch para España. Con series antiguas o poco conocidas a veces fallan.
      </Txt>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: space.lg,
    gap: space.md,
  },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip: {
    // Igual que los de `Chips`, para que no parezcan otro tipo de botón.
    paddingVertical: 6,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  toggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    padding: space.md,
  },
  dot: { width: 18, height: 18, borderRadius: radius.pill, borderWidth: 2 },
})
