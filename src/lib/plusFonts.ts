// Moji Plus: the preview font can be any font installed on the system (see FORK.md).
import { useEffect, useState } from 'react'

/** CSS generic families: written bare, since quoting one turns it into a font name. */
const GENERIC_FAMILIES = new Set([
  'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'math', 'emoji', 'fangsong',
  'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded'
])

interface LocalFontData {
  family: string
}

let installedFonts: Promise<string[]> | null = null

/**
 * Font families installed on the system, sorted and without duplicates, through Chromium's
 * Local Font Access API. An empty list when it is missing or refused: the built-in choices remain.
 */
export function plusInstalledFonts(): Promise<string[]> {
  installedFonts ??= (async () => {
    const query = (window as Window & { queryLocalFonts?: () => Promise<LocalFontData[]> }).queryLocalFonts
    if (typeof query !== 'function') return []
    try {
      const fonts = await query.call(window)
      const families = new Set(fonts.map((font) => font.family.trim()).filter(Boolean))
      // Names starting with a dot are system-private on macOS (.SF NS and the like).
      return [...families].filter((family) => !family.startsWith('.')).sort((a, b) => a.localeCompare(b))
    } catch {
      return []
    }
  })()
  return installedFonts
}

/** The installed families, or null while they load. */
export function usePlusInstalledFonts(): string[] | null {
  const [fonts, setFonts] = useState<string[] | null>(null)
  useEffect(() => {
    let alive = true
    void plusInstalledFonts().then((list) => {
      if (alive) setFonts(list)
    })
    return () => {
      alive = false
    }
  }, [])
  return fonts
}

/** A family name as a CSS string, escaped so no name can end the string or a `<style>` block. */
function quotedFamily(name: string): string {
  return `"${name.replace(/[\\"<>\u0000-\u001f\u007f]/g, (char) => `\\${char.charCodeAt(0).toString(16)} `)}"`
}

/**
 * A saved font setting as a CSS `font-family` list ending in `fallback` (the app's sans-serif stack
 * for the preview, its monospaced one for the editor), so a font that is no longer installed falls
 * back to the default instead of the browser's serif. Empty means the fallback alone. A hand-edited
 * list (`Lexend, serif`) keeps working: each name is quoted on its own.
 */
export function plusFontFamilyCss(value: string, fallback = 'var(--font-sans)'): string {
  const families = value
    .split(',')
    .map((part) => part.trim().replace(/^(['"])(.*)\1$/, '$2').trim())
    .filter(Boolean)
    .map((name) => (GENERIC_FAMILIES.has(name.toLowerCase()) ? name.toLowerCase() : quotedFamily(name)))
  return [...families, fallback].join(', ')
}

/**
 * Which families draw every character at the same width, measured on a canvas: the Local Font
 * Access API does not say. Narrow and wide letters are compared, which a proportional font fails.
 */
export function plusMonospacedFonts(families: string[]): Set<string> {
  const context = document.createElement('canvas').getContext('2d')
  const monospaced = new Set<string>()
  if (!context) return monospaced
  for (const family of families) {
    context.font = `20px ${quotedFamily(family)}`
    const narrow = context.measureText('iiiiiiiiii').width
    const wide = context.measureText('WWWWWWWWWW').width
    if (narrow > 0 && Math.abs(narrow - wide) < 0.5) monospaced.add(family)
  }
  return monospaced
}
