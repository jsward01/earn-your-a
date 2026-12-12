import type { FullRewardSettings, RewardHold } from "./rewards";

export interface AssignmentRow {
  id: string;
  family_id: string;
  student_id: string;
  title: string;
  subject: string;
  type: "assignment" | "quiz" | "test";
  due_date: string;
  status: "pending" | "graded" | "missing";
  grade: number | null;
  makeup_deadline: string | null;
  makeup_used: number;
  /** 1 = due before the student's rewards started: recorded for averages, never priced (see migration 0012). */
  history_only: number;
  /** 1 = in a class the parent set to Track only: recorded, priced at $0 (see migration 0016). */
  track_only: number;
  /** Why a passing grade doesn't pay the normal reward (see RewardHold, migration 0023); NULL = normal pricing. */
  reward_hold: RewardHold | null;
  /** A parent's hand-set reward (migration 0024); NULL = priced by the rules. */
  reward_override: number | null;
  /** SUM of the ledger rows tied to this assignment; NULL when it has none. Only present on rows read via ASSIGNMENT_SELECT. */
  recorded_reward?: number | null;
  /** The payout that settled (archived + locked) this item; NULL while it's still current. */
  payout_id?: string | null;
  /** When that payout was approved. Only present on rows read via ASSIGNMENT_SELECT. */
  paid_at?: string | null;
}

/**
 * House rule: a missing or low (<passingThreshold) assignment/test/quiz gets a
 * fixed makeup window from the moment it first enters that state. Editing the
 * grade/status while already inside a window does not reset its deadline —
 * once the window closes the penalty is meant to lock in permanently.
 */
export function nextMakeupState(
  current: { deadline: string | null },
  status: string,
  grade: number | null,
  passingThreshold: number,
  makeupWindowDays: number,
  /** The family's local calendar day ("YYYY-MM-DD", see `familyToday`). Not the UTC date: in the evening in the
   *  Americas UTC is already tomorrow, which made 7-day windows read "8d to retake". */
  today: string,
): { deadline: string | null; used: number } {
  const needsMakeup = status === "missing" || (status === "graded" && grade !== null && grade < passingThreshold);

  if (!needsMakeup) {
    return { deadline: null, used: current.deadline ? 1 : 0 };
  }
  if (current.deadline) {
    return { deadline: current.deadline, used: 0 };
  }
  // Retakes turned off (a 0-day window): no new window opens. One opened before the switch keeps running above.
  if (makeupWindowDays <= 0) {
    return { deadline: null, used: 0 };
  }
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + makeupWindowDays);
  return { deadline: d.toISOString().slice(0, 10), used: 0 };
}

export interface RetakeRules {
  passingThreshold: number;
  makeupWindowDays: number;
  retakeAssignments: boolean;
  retakeQuizzes: boolean;
  retakeTests: boolean;
  windowFromDue: boolean;
}

/** Does a LOW grade on this kind of work get a retake window? (Missing work always does while retakes are on.) */
export function retakeAllowedFor(type: string, rules: RetakeRules): boolean {
  return type === "test" ? rules.retakeTests : type === "quiz" ? rules.retakeQuizzes : rules.retakeAssignments;
}

/**
 * The family's full retake rule, on top of `nextMakeupState`:
 * - a reward set by hand has no window (a retake can't change it);
 * - a low grade only gets a window for the kinds of work the parent allows;
 * - with `windowFromDue`, the window is due date + N days, always worked out from the due date (so it may already be
 *   over when the grade is entered: then the retake chip never shows, and a late passing retake is "Retaken too late"
 *   when that switch is on). Otherwise it opens when the grade is entered and stays put (nextMakeupState).
 */
export function makeupWindowFor(
  current: { deadline: string | null },
  item: { type: string; status: string; grade: number | null; dueDate: string; rewardOverride: number | null },
  rules: RetakeRules,
  today: string,
): { deadline: string | null; used: number } {
  const low = item.status === "graded" && item.grade !== null && item.grade < rules.passingThreshold;
  const passing = item.status === "graded" && item.grade !== null && item.grade >= rules.passingThreshold;
  const needs = item.status === "missing" || (low && retakeAllowedFor(item.type, rules));
  if (item.rewardOverride !== null || !needs) {
    return { deadline: null, used: current.deadline && passing && item.rewardOverride === null ? 1 : 0 };
  }
  if (!rules.windowFromDue) {
    return nextMakeupState(current, item.status, item.grade, rules.passingThreshold, rules.makeupWindowDays, today);
  }
  if (rules.makeupWindowDays <= 0) return { deadline: current.deadline, used: 0 };
  return nextMakeupState({ deadline: null }, item.status, item.grade, rules.passingThreshold, rules.makeupWindowDays, item.dueDate);
}

/**
 * Which finished work a payout settles. Graded and missing items are archived, EXCEPT ones whose makeup window is
 * still open — a failed test with days left to retake must stay editable, or the retake could never reverse its
 * penalty (that's what the holdback is for). Pending work is never archived, and neither is history work (it was never
 * owed anything, so it has its own "Before rewards started" list instead of sitting under a payout), nor is Track only
 * work (same reason; it has its own "Track only" list).
 */
export const ARCHIVE_ON_PAYOUT_WHERE = `payout_id IS NULL AND history_only = 0 AND track_only = 0 AND status IN ('graded', 'missing') AND NOT (makeup_deadline IS NOT NULL AND makeup_deadline >= date('now'))`;

export const ARCHIVED_MESSAGE = "This work was paid out, so it's archived under Past Grades and can't be edited.";

export function toAssignmentJson(row: AssignmentRow) {
  return {
    id: row.id,
    title: row.title,
    subject: row.subject,
    type: row.type,
    dueDate: row.due_date,
    status: row.status,
    grade: row.grade,
    makeupDeadline: row.makeup_deadline,
    makeupUsed: row.makeup_used === 1,
    historyOnly: row.history_only === 1,
    trackOnly: row.track_only === 1,
    rewardHold: row.reward_hold ?? null,
    rewardOverride: row.reward_override ?? null,
    // What the ledger actually recorded for this item (null = nothing, i.e. $0). Cards show this for graded
    // work so they can't disagree with the money even after the family's reward settings change.
    recordedReward: row.recorded_reward ?? null,
    // Set once a payout has settled this item: it's archived under Past Grades and can no longer be edited.
    payoutId: row.payout_id ?? null,
    paidAt: row.paid_at ?? null,
  };
}

export const ASSIGNMENT_SELECT = `SELECT a.*, (SELECT SUM(t.amount) FROM reward_transactions t WHERE t.assignment_id = a.id) AS recorded_reward, (SELECT p.resolved_at FROM payout_requests p WHERE p.id = a.payout_id) AS paid_at FROM assignments a`;

export const REWARD_HOLDS: readonly RewardHold[] = ["forfeit", "late_retake"];

/**
 * The reward hold an assignment has after an edit (or on creation, when `before` is null).
 * - A parent's explicit choice in this request wins (`explicit`, including null = clear it).
 * - History and Track only work keep whatever they had (they're never priced anyway).
 * - strictRetakeWindow: a failing grade that becomes passing after its retake window closed → 'late_retake'.
 * - missingForfeits: work that is, or just was, missing, or that the school marked Late → 'forfeit'.
 * - Otherwise a hold, once set, stays (that's the point: turning the work in later doesn't undo it).
 * `today` is a UTC YYYY-MM-DD, the same clock the makeup deadline is written in.
 */
export function nextRewardHold(opts: {
  current: RewardHold | null;
  before: { status: AssignmentRow["status"]; grade: number | null; makeupDeadline: string | null } | null;
  after: { status: AssignmentRow["status"]; grade: number | null };
  explicit?: RewardHold | null;
  late?: boolean;
  exempt: boolean;
  settings: Pick<FullRewardSettings, "missingForfeits" | "strictRetakeWindow" | "passingThreshold">;
  today: string;
}): RewardHold | null {
  const { current, before, after, settings } = opts;
  if (opts.explicit !== undefined) return opts.explicit;
  if (opts.exempt || current === "late_retake") return current;
  const pass = settings.passingThreshold;
  if (
    settings.strictRetakeWindow && before && before.status === "graded" && before.grade !== null && before.grade < pass &&
    before.makeupDeadline !== null && before.makeupDeadline < opts.today &&
    after.status === "graded" && after.grade !== null && after.grade >= pass
  ) {
    return "late_retake";
  }
  if (current) return current;
  if (settings.missingForfeits && (opts.late || after.status === "missing" || before?.status === "missing")) return "forfeit";
  return null;
}

/** The change-history wording for a reward hold being set or cleared. */
export function holdNote(hold: RewardHold | null): string {
  if (hold === "forfeit") return "Reward forfeited (missing or late)";
  if (hold === "late_retake") return "Retaken after the window closed, penalty stays";
  return "Normal reward restored";
}

/** The largest hand-set reward either way (a typo guard, not a policy). */
export const MAX_REWARD_OVERRIDE = 10000;

/** null when fine, otherwise the message to send back. */
export function rewardOverrideError(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "number" || !Number.isFinite(v)) return "rewardOverride must be a number or null";
  if (Math.abs(v) > MAX_REWARD_OVERRIDE) return `rewardOverride must be between -${MAX_REWARD_OVERRIDE} and ${MAX_REWARD_OVERRIDE}`;
  return null;
}

/** History and Track only work never open a makeup window (there's no penalty to win back). */
export const NO_MAKEUP = { deadline: null, used: 0 } as const;

/** Is work due on `dueDate` before this student's rewards started? (No start date = rewards always on.) */
export async function isBeforeRewardsStart(db: D1Database, studentId: string, dueDate: string): Promise<boolean> {
  const row = await db.prepare("SELECT rewards_start_date FROM users WHERE id = ?").bind(studentId).first<{ rewards_start_date: string | null }>();
  return !!row?.rewards_start_date && dueDate < row.rewards_start_date;
}

export async function getAssignmentRow(db: D1Database, id: string): Promise<AssignmentRow | null> {
  return db.prepare(`${ASSIGNMENT_SELECT} WHERE a.id = ?`).bind(id).first<AssignmentRow>();
}
