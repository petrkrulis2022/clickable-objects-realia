// The plan strip (docs/PRD.md, "14. The plan strip"): teacher-private,
// one row per stage. The timing rules live here, free of the DOM, so
// they can be tested on their own.

/** How far past its planned minutes a stage may run before its time turns amber. */
export const OVERRUN_GRACE_MS = 2 * 60 * 1000;

/** "07:05" — minutes can pass 99 in a long lesson; they are never wrapped. */
export function formatClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** "5 min", "2.5 min", or "" when the stage has no estimate — never a guessed time. */
export function formatPlanned(minutes: number | undefined): string {
  return minutes === undefined ? "" : `${minutes} min`;
}

/** True once the current stage has run more than two minutes past its plan. A stage with no estimate never overruns. */
export function isOverrun(stageElapsedMs: number, minutes: number | undefined): boolean {
  return minutes !== undefined && stageElapsedMs > minutes * 60 * 1000 + OVERRUN_GRACE_MS;
}

export type RowProgress = "done" | "current" | "upcoming";

/** A stage is done once it has been on the stage and the lesson moved on from it. */
export function rowProgress(index: number, currentIndex: number, visited: ReadonlySet<number>): RowProgress {
  if (index === currentIndex) return "current";
  return visited.has(index) ? "done" : "upcoming";
}
