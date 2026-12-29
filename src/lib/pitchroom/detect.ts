export function detectKey(notes: VocalNote[]): { root: number; mode: 'major' | 'minor'; label: string } | null {
  const lead = notes.filter(n => !n.harmony && n.end - n.start >= 0.05).sort((a, b) => a.start - b.start)
  if (!lead.length) return null

  const weights = Array.from({ length: 12 }, () => 0)
  let totalWeight = 0

  for (let i = 0; i < lead.length; i += 1) {
    const note = lead[i]
    const pc = (((note.pitch % 12) + 12) % 12)
    const dur = Math.max(0.05, note.end - note.start)
    // Favor sustained notes over short passing tones, plus slight weight on first/last notes
    const edgeBonus = i === 0 || i === lead.length - 1 ? 1.2 : 1.0
    const w = (dur ** 1.35) * edgeBonus
    weights[pc] += w
    totalWeight += w
  }

  if (totalWeight <= 0) return null

  let bestRoot = 0
  let bestMode: 'major' | 'minor' = 'major'
  let bestScore = -Infinity

  const candidateModes: Array<{ mode: 'major' | 'minor'; intervals: number[]; profile: number[] }> = [
    { mode: 'major', intervals: SCALE_INTERVALS.major, profile: MAJOR_PROFILE },
    { mode: 'minor', intervals: SCALE_INTERVALS.minor, profile: MINOR_PROFILE },
  ]

  for (let root = 0; root < 12; root += 1) {
    const rotated = Array.from({ length: 12 }, (_, step) => weights[(root + step) % 12])

    for (const { mode, intervals, profile } of candidateModes) {
      const scaleSet = new Set(intervals)
      let inScaleWeight = 0
      for (let step = 0; step < 12; step += 1) {
        if (scaleSet.has(step)) inScaleWeight += rotated[step]
      }
      const inScaleRatio = inScaleWeight / totalWeight
      const corr = pearsonCorrelation(rotated, profile)

      // Tonic (0) and fifth (7) presence help distinguish closely related keys
      const tonicRatio = rotated[0] / totalWeight
      const fifthRatio = rotated[7] / totalWeight
      const harmonicAnchor = tonicRatio * 0.35 + fifthRatio * 0.15

      const combined = corr * 0.65 + inScaleRatio * 0.35 + harmonicAnchor
      if (combined > bestScore) {
        bestScore = combined
        bestRoot = root
        bestMode = mode
      }
    }
  }

  return {
    root: bestRoot,
    mode: bestMode,
    label: `${ROOT_NAMES[bestRoot]} ${bestMode === 'major' ? 'Major' : 'Minor'}`,
  }
}
