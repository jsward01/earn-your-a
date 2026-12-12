export interface FullRewardSettings {
  assignmentReward: number;
  quizReward: number;
  testReward: number;
  /** What finishing BELOW the pass mark costs, per kind of work (0 = no penalty). */
  assignmentPenalty: number;
  quizPenalty: number;
  testPenalty: number;
  /** Missing work costs the same as a failing grade of its type (off = missing just earns nothing). */
  penalizeMissing: boolean;
  /** Work that was ever missing (or marked Late) pays nothing when turned in; a failing grade still costs its penalty. */
  missingForfeits: boolean;
  /** A passing retake after the retake window closed keeps the penalty. */
  strictRetakeWindow: boolean;
  passingThreshold: number;
  /** 0 = retakes are off: failing or missing work never gets a retake window. */
  makeupWindowDays: number;
  /** Which kinds of work get a retake window for a LOW grade (missing work always does while retakes are on). */
  retakeAssignments: boolean;
  retakeQuizzes: boolean;
  retakeTests: boolean;
  /** The window counts from the due date (true) or from when the grade/missing mark is entered (false). */
  windowFromDue: boolean;
  /** A fixed amount, or a percentage of the balance, depending on holdbackType. */
  holdback: number;
  holdbackType: HoldbackType;
  rewardType: "money" | "screen" | "points" | "custom";
  payoutSchedule: "request" | "monthly" | "manual";
}

export type HoldbackType = "amount" | "percent";

interface RewardSettingsRow {
  assignment_reward: number;
  quiz_reward: number;
  test_reward: number;
  assignment_penalty: number;
  quiz_penalty: number;
  test_penalty: number;
  missing_penalty: number;
  missing_forfeits: number;
  strict_retake_window: number;
  passing_threshold: number;
  makeup_window_days: number;
  retake_assignments: number;
  retake_quizzes: number;
  retake_tests: number;
  window_from_due: number;
  holdback: number;
  holdback_type: HoldbackType;
  reward_type: FullRewardSettings["rewardType"];
  payout_schedule: FullRewardSettings["payoutSchedule"];
}

const DEFAULT_SETTINGS: FullRewardSettings = {
  assignmentReward: 3,
  quizReward: 10,
  testReward: 20,
  assignmentPenalty: 0,
  quizPenalty: 10,
  testPenalty: 20,
  penalizeMissing: false,
  missingForfeits: false,
  strictRetakeWindow: false,
  passingThreshold: 70,
  makeupWindowDays: 7,
  retakeAssignments: true,
  retakeQuizzes: true,
  retakeTests: true,
  windowFromDue: false,
  holdback: 20,
  holdbackType: "amount",
  rewardType: "money",
  payoutSchedule: "request",
};

export async function getFullRewardSettings(db: D1Database, familyId: string): Promise<FullRewardSettings> {
  const row = await db
    .prepare(
      `SELECT assignment_reward, quiz_reward, test_reward, assignment_penalty, quiz_penalty, test_penalty, missing_penalty, missing_forfeits, strict_retake_window, passing_threshold, makeup_window_days, retake_assignments, retake_quizzes, retake_tests, window_from_due, holdback, holdback_type, reward_type, payout_schedule
       FROM reward_settings WHERE family_id = ?`,
    )
    .bind(familyId)
    .first<RewardSettingsRow>();
  if (!row) return DEFAULT_SETTINGS;
  return {
    assignmentReward: row.assignment_reward,
    quizReward: row.quiz_reward,
    testReward: row.test_reward,
    assignmentPenalty: row.assignment_penalty,
    quizPenalty: row.quiz_penalty,
    testPenalty: row.test_penalty,
    penalizeMissing: !!row.missing_penalty,
    missingForfeits: !!row.missing_forfeits,
    strictRetakeWindow: !!row.strict_retake_window,
    passingThreshold: row.passing_threshold,
    makeupWindowDays: row.makeup_window_days,
    retakeAssignments: row.retake_assignments !== 0,
    retakeQuizzes: row.retake_quizzes !== 0,
    retakeTests: row.retake_tests !== 0,
    windowFromDue: !!row.window_from_due,
    holdback: row.holdback,
    holdbackType: row.holdback_type ?? "amount",
    rewardType: row.reward_type,
    payoutSchedule: row.payout_schedule,
  };
}

const roundCents = (n: number): number => Math.round(n * 100) / 100;

/**
 * How much of `balance` is held back against upcoming penalties. A fixed amount is held back as-is (even when the
 * balance is smaller, which just leaves nothing available); a percentage is taken of the current balance, rounded
 * to the cent, and is zero when the balance is zero or negative.
 */
export function holdbackFor(balance: number, s: Pick<FullRewardSettings, "holdback" | "holdbackType">): number {
  if (s.holdbackType === "percent") return roundCents((Math.max(0, balance) * s.holdback) / 100);
  return s.holdback;
}

/** What a payout request may ask for: the balance minus the holdback, never below zero. */
export function availableFor(balance: number, s: Pick<FullRewardSettings, "holdback" | "holdbackType">): number {
  return Math.max(0, roundCents(balance - holdbackFor(balance, s)));
}

interface AssignmentForReward {
  type: "assignment" | "quiz" | "test";
  status: "pending" | "graded" | "missing";
  grade: number | null;
  title: string;
  /** Work from before the student's rewards started: recorded, never priced. */
  historyOnly?: boolean;
  /** Work in a class the parent set to Track only: recorded, never priced. */
  trackOnly?: boolean;
  /** See RewardHold: 'forfeit' = a passing grade pays nothing; 'late_retake' = a passing grade keeps the penalty. */
  rewardHold?: RewardHold | null;
  /** A parent's hand-set amount: wins over every rule below (0 = no ledger entry). */
  rewardOverride?: number | null;
}

/**
 * Why a passing grade doesn't pay the normal reward (set by nextRewardHold in assignments.ts, clearable by a parent):
 * - 'forfeit': the work was missing (or marked Late) at some point, and the family's missingForfeits switch is on.
 * - 'late_retake': a failing grade was retaken after its window closed, and the strictRetakeWindow switch is on.
 */
export type RewardHold = "forfeit" | "late_retake";

/**
 * House rules (mirrors src/lib/rewards.ts's getRewardStatus, but driven by the family's configured amounts):
 * - At or above the pass mark: +the reward for that kind of work (assignment / quiz / test each have their own).
 * - Below the pass mark: -the penalty for that kind of work. Regular assignments default to a $0 penalty, so a
 *   failing assignment leaves no ledger entry; quizzes and tests default to losing what they would have paid.
 *   A penalty is reversible: once a retake passes, re-syncing replaces it with the reward.
 * - Missing work has no ledger entry, unless the family turned on penalizeMissing: then it costs the same as a failing
 *   grade of its type (nothing when that penalty is 0). Turning it in and passing replaces that with the reward.
 * - A reward hold changes only what a PASSING grade pays: 'forfeit' pays nothing, 'late_retake' keeps the penalty.
 * - A parent's hand-set amount (rewardOverride) wins over all of the above and below.
 * - Ungraded work never has a ledger entry.
 * - History work (due before the student's rewards started) never has a ledger entry.
 * - Neither does work in a Track only class.
 */
export function computeAssignmentReward(
  a: AssignmentForReward,
  settings: FullRewardSettings,
): { amount: number; reason: string } | null {
  if (a.rewardOverride !== undefined && a.rewardOverride !== null) {
    return a.rewardOverride === 0 ? null : { amount: a.rewardOverride, reason: a.title };
  }
  if (a.historyOnly || a.trackOnly) return null;

  const reward = a.type === "assignment" ? settings.assignmentReward : a.type === "quiz" ? settings.quizReward : settings.testReward;
  const penalty = a.type === "assignment" ? settings.assignmentPenalty : a.type === "quiz" ? settings.quizPenalty : settings.testPenalty;

  if (a.status === "missing") return settings.penalizeMissing && penalty > 0 ? { amount: -penalty, reason: a.title } : null;
  if (a.status !== "graded" || a.grade === null) return null;

  if (a.grade >= settings.passingThreshold) {
    if (a.rewardHold === "forfeit") return null;
    if (a.rewardHold === "late_retake") return penalty > 0 ? { amount: -penalty, reason: a.title } : null;
    return { amount: reward, reason: a.title };
  }
  return penalty > 0 ? { amount: -penalty, reason: a.title } : null;
}

/**
 * Reconciles the single reward_transactions row tied to this assignment with
 * its current graded state: delete whatever was there, insert the fresh
 * amount (if any). Keeps the ledger a pure function of "current assignment
 * state" for assignment-linked entries, while payout entries (no assignment_id)
 * are untouched.
 */
export async function syncAssignmentRewardTransaction(
  db: D1Database,
  ctx: { assignmentId: string; familyId: string; studentId: string },
  assignment: AssignmentForReward,
  settings: FullRewardSettings,
): Promise<void> {
  await db.prepare("DELETE FROM reward_transactions WHERE assignment_id = ?").bind(ctx.assignmentId).run();

  const reward = computeAssignmentReward(assignment, settings);
  if (!reward) return;

  await db
    .prepare(
      `INSERT INTO reward_transactions (id, family_id, student_id, assignment_id, amount, reason)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(crypto.randomUUID(), ctx.familyId, ctx.studentId, ctx.assignmentId, reward.amount, reward.reason)
    .run();
}

export async function getBalance(db: D1Database, studentId: string): Promise<number> {
  const row = await db
    .prepare("SELECT COALESCE(SUM(amount), 0) as balance FROM reward_transactions WHERE student_id = ?")
    .bind(studentId)
    .first<{ balance: number }>();
  return row?.balance ?? 0;
}
