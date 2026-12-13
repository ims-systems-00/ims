/**
 * Completion and milestone moments (iMS OS kit v1.0).
 *
 * Which moment for which action — play only after the server confirms:
 * | Action                                                   | Level  | Call                                              |
 * |----------------------------------------------------------|--------|---------------------------------------------------|
 * | Task ticked, training recorded, document acknowledged    | small  | c.small(rowEl, { toast })                         |
 * | Risk mitigated, incident closed                          | medium | c.medium(cardEl, { toast, points: true })         |
 * | Audit scheduled                                          | medium | await c.flyTo(titleEl, dayEl); c.medium(cardEl, { stamp: "Scheduled" }) |
 * | Policy renewed, certificate added                        | medium | c.medium(cardEl, { stamp: "Renewed", toast })     |
 * | Module 100%, Relyable band up, nothing overdue, streaks  | big    | useMilestone(reached, { id, title, text, medal }) |
 *
 * In use today:
 * - small:  task complete, training result / record / certificate, leave approved, ASL evaluation,
 *           inventory check passed / sighting / In service / Disposed, tender answers approved,
 *           form submitted, new document version
 * - medium: risk mitigated, incident closed, audit scheduled / completed, document approved,
 *           OFI implemented, management review completed, tender submitted, legal register reviewed
 * - big:    training matrix complete, toolkit 100%, all clear (org + personal), Relyable band up
 *
 * Sheets: mark the element with data-celebrate-id (and an inner data-celebrate-status for the
 * badge), then `await c.mediumAt(id, opts)` after switching back to view mode. Lists: give
 * EntityTableRow a `celebrateId`. Polish: <AnimatedValue> for stat values; StatusBadge animates
 * its own label changes; <LifecycleStepDot> for timeline steps.
 */
export { celebrate } from "./celebrate";
export type { Celebrate, CelebrateLevel, MediumOptions, SmallOptions } from "./celebrate";
export type { CelebrateSound } from "./sounds";
export type { MilestonePayload } from "./milestone-store";
export { useCelebratePreferences } from "./preferences";
export { setScoreTarget, consumePointsOrigin } from "./score-target";
export { hasMilestoneFired, markMilestoneFired } from "./milestone-registry";
export { prefersReducedMotion } from "./motion";
export { CelebrationHost } from "./components/celebration-host";
export { AnimatedNumber, AnimatedValue } from "./components/animated-number";
export { ProgressRing } from "./components/progress-ring";
export { FlipText, StatusSwap } from "./components/value-transition";
export { LifecycleStepDot } from "./components/lifecycle-step-dot";
export { useCelebrate } from "./hooks/use-celebrate";
export { useMilestone, resetMilestoneSession } from "./hooks/use-milestone";
export { useAnimatedValue } from "./hooks/use-animated-value";
