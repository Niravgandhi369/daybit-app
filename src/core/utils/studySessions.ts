import type { StudySession } from "../models"

function resolveSessionTimestampMs(session: StudySession): number {
  const startMs = Date.parse(session.startTime)
  if (Number.isFinite(startMs)) return startMs
  const endMs = Date.parse(session.endTime)
  if (Number.isFinite(endMs)) return endMs
  const createdMs = Date.parse(session.createdAt)
  return Number.isFinite(createdMs) ? createdMs : 0
}

/**
 * Returns a new array of study sessions ordered newest-first by actual timestamps,
 * falling back cleanly to endTime/createdAt for missing/invalid timestamps.
 */
export function sortStudySessionsNewestFirst(
  sessions: StudySession[],
): StudySession[] {
  return [...sessions].sort((a, b) => {
    const diff = resolveSessionTimestampMs(b) - resolveSessionTimestampMs(a)
    if (diff !== 0) return diff
    const endDiff = (Date.parse(b.endTime) || 0) - (Date.parse(a.endTime) || 0)
    if (endDiff !== 0) return endDiff
    return (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)
  })
}
