import { test } from "node:test"
import assert from "node:assert/strict"
import { sortStudySessionsNewestFirst } from "../../src/core/utils/studySessions"
import type { StudySession } from "../../src/core/models"

function makeSession(
  overrides: Partial<StudySession> & { id: string },
): StudySession {
  return {
    userId: "usr-local-demo",
    deviceId: "dev-desktop-local",
    source: "manual",
    title: "Timed Focus Session",
    startTime: "2026-11-26T00:00:00.000Z",
    endTime: "2026-11-26T00:30:00.000Z",
    durationSeconds: 1800,
    status: "confirmed",
    syncStatus: "local_only",
    version: 1,
    createdAt: "2026-11-26T00:30:00.000Z",
    updatedAt: "2026-11-26T00:30:00.000Z",
    deletedAt: null,
    ...overrides,
  }
}

test("Study Session History sorts newest first by actual timestamps (Nov 25 -> Nov 26) without mutating or dropping sessions", () => {
  const input: StudySession[] = [
    makeSession({
      id: "nov25-2259",
      startTime: "2026-11-25T17:29:13.240Z",
      endTime: "2026-11-25T18:14:20.240Z",
      durationSeconds: 66,
    }),
    makeSession({
      id: "nov26-1256",
      startTime: "2026-11-26T07:26:24.883Z",
      endTime: "2026-11-26T09:30:28.883Z",
      durationSeconds: 3052,
    }),
    makeSession({
      id: "nov26-1519",
      startTime: "2026-11-26T09:49:34.587Z",
      endTime: "2026-11-26T12:01:20.587Z",
      durationSeconds: 4633,
    }),
  ]

  const sorted = sortStudySessionsNewestFirst(input)
  assert.deepEqual(
    sorted.map((s) => s.id),
    ["nov26-1519", "nov26-1256", "nov25-2259"],
  )
  assert.deepEqual(
    sorted.map((s) => s.durationSeconds),
    [4633, 3052, 66],
  )
  // Original array must remain unmutated
  assert.deepEqual(
    input.map((s) => s.id),
    ["nov25-2259", "nov26-1256", "nov26-1519"],
  )
})

test("Study Session History handles tie-breaking and invalid/missing timestamps gracefully", () => {
  const input: StudySession[] = [
    makeSession({
      id: "invalid-ts",
      startTime: "not-a-date",
      endTime: "",
      createdAt: "also-invalid",
      durationSeconds: 120,
    }),
    makeSession({
      id: "tie-earlier-end",
      startTime: "2026-11-26T10:00:00.000Z",
      endTime: "2026-11-26T10:15:00.000Z",
      durationSeconds: 900,
    }),
    makeSession({
      id: "tie-later-end",
      startTime: "2026-11-26T10:00:00.000Z",
      endTime: "2026-11-26T10:45:00.000Z",
      durationSeconds: 2700,
    }),
    makeSession({
      id: "fallback-endtime",
      startTime: "",
      endTime: "2026-11-26T12:00:00.000Z",
      durationSeconds: 600,
    }),
  ]

  const sorted = sortStudySessionsNewestFirst(input)
  assert.equal(sorted.length, 4)
  assert.deepEqual(
    sorted.map((s) => s.id),
    ["fallback-endtime", "tie-later-end", "tie-earlier-end", "invalid-ts"],
  )
})
