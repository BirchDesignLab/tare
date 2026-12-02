// A weight in tokens as a chip reads it: `7.8k` under 10k, `12k` above. Tool rows and agent rows share it.

const kilo = (n: number): string => (n >= 999_500 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n)))

export const weightText = (tokens: number): string => (tokens < 10_000 ? `${(Math.round(tokens / 100) / 10).toFixed(1)}k` : kilo(tokens))
