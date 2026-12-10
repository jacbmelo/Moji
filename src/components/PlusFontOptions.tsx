// Moji Plus: the installed fonts in the font pop-ups of Settings (see FORK.md).
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { plusMonospacedFonts, usePlusInstalledFonts } from '../lib/plusFonts'

interface PlusFontOptionsProps {
  /** The saved font setting. */
  current: string
  /** Values the pop-up already lists. */
  builtIn: string[]
  /** List monospaced fonts in a group of their own, first (the source editor). */
  splitMonospaced?: boolean
}

/**
 * Options after the built-in ones: the saved font when it is neither built in nor installed
 * (so the pop-up does not show another font in its place), then every installed family.
 */
export function PlusFontOptions({ current, builtIn, splitMonospaced = false }: PlusFontOptionsProps): JSX.Element {
  const { t } = useTranslation()
  const installed = usePlusInstalledFonts()
  // Keyed on the values, not the array: callers build `builtIn` on every render.
  const builtInKey = builtIn.join('\n')
  const families = useMemo(() => (installed ?? []).filter((family) => !builtIn.includes(family)), [installed, builtInKey])
  const monospaced = useMemo(() => (splitMonospaced ? plusMonospacedFonts(families) : new Set<string>()), [families, splitMonospaced])
  const missing = current.trim() !== '' && !builtIn.includes(current) && !families.includes(current)
  const group = (label: string, list: string[]): JSX.Element | null => (list.length === 0 ? null : (
    <optgroup label={label}>
      {list.map((family) => (
        <option key={family} value={family}>
          {family}
        </option>
      ))}
    </optgroup>
  ))
  return (
    <>
      {missing && (
        <option value={current}>
          {/* Only once the list has loaded: until then "not installed" may be wrong. */}
          {installed && installed.length > 0 ? t('plus.fonts.notInstalled', { name: current }) : current}
        </option>
      )}
      {splitMonospaced ? (
        <>
          {group(t('plus.fonts.monospaced'), families.filter((family) => monospaced.has(family)))}
          {group(t('plus.fonts.other'), families.filter((family) => !monospaced.has(family)))}
        </>
      ) : (
        group(t('plus.fonts.installed'), families)
      )}
    </>
  )
}
