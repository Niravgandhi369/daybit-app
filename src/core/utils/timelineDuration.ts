/** Fixed one-hour scale, shared by completed and current-hour session slices. */
export function timelineDurationWidth(seconds: number): string {
  const duration = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
  return `${Math.min(100, duration / 3600 * 100)}%`
}
