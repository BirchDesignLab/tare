// The helper the mod built on its price block; the block itself is tare's shared one.
import { ALIASES, FALLBACK, LIST_PRICES } from '../../shared/prices'

/** The input price per million tokens of a model or a bare family name, and whether it is a guess (no row matched). */
export const inputPrice = (model: string): { in: number; isEstimate: boolean } => {
  const id = ALIASES[model.toLowerCase()] ?? model
  const listed = LIST_PRICES.find(([re]) => re.test(id))?.[1]

  return { in: (listed ?? FALLBACK).in, isEstimate: listed === undefined }
}
