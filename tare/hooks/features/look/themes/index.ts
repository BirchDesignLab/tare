// The theme registry: one object per look, each from its own folder. A theme implementer edits their folder only;
// adding a fourth look is a line here and a card in the pane.

import type { LookId, LookTheme, ThemeId } from '../types'
import { balance } from './balance/index'
import { meniscus } from './meniscus/index'
import { thermal } from './thermal/index'

export const THEMES: Readonly<Record<ThemeId, LookTheme>> = { balance, meniscus, thermal }

/** The theme of a look; undefined for `none`, the app's own. */
export const themeOf = (id: LookId): LookTheme | undefined => (id === 'none' ? undefined : THEMES[id])
