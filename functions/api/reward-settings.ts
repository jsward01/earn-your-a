import type { Env } from "../_lib/env";
import { getSessionUser } from "../_lib/session";
import { makeupWindowFor } from "../_lib/assignments";
import { familyToday } from "../_lib/familyDate";

function json(data: unknown, status: number): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

type RewardType = "money" | "screen" | "points" | "custom";
type PayoutSchedule = "request" | "monthly" | "manual";
type HoldbackType = "amount" | "percent";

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
  reward_type: RewardType;
  excellence_bonus: number;
  streak_bonus: number;
  payout_schedule: PayoutSchedule;
  custom_unit: string;
}

interface RewardSettingsBody {
  assignmentReward: number;
  quizReward: number;
  testReward: number;
  /** What finishing below the pass mark costs, per kind of work (0 = none). */
  assignmentPenalty: number;
  quizPenalty: number;
  testPenalty: number;
  /** Missing work costs the same as a failing grade of its type. */
  penalizeMissing: boolean;
  /** Work that was ever missing (or marked Late) pays nothing when turned in. */
  missingForfeits: boolean;
  /** A passing retake after the retake window closed keeps the penalty. */
  strictRetakeWindow: boolean;
  passingThreshold: number;
  /** Days to retake missing or failing work; 0 = retakes are off. */
  makeupWindow: number;
  /** Which kinds of work get a retake window for a low grade (missing work always does while retakes are on). */
  retakeAssignments: boolean;
  retakeQuizzes: boolean;
  retakeTests: boolean;
  /** The window counts from the due date instead of from when the grade is entered. */
  windowFromDue: boolean;
  /** A fixed amount, or a percentage of the balance when holdbackType is 'percent'. */
  holdback: number;
  holdbackType: HoldbackType;
  rewardType: RewardType;
  excellenceBonus: boolean;
  streakBonus: boolean;
  payoutSchedule: PayoutSchedule;
  /** Only shown when rewardType is 'custom'. */
  customUnit: string;
}

const DEFAULT_SETTINGS: RewardSettingsBody = {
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
  makeupWindow: 7,
  retakeAssignments: true,
  retakeQuizzes: true,
  retakeTests: true,
  windowFromDue: false,
  holdback: 20,
  holdbackType: "amount",
  rewardType: "money",
  excellenceBonus: true,
  streakBonus: true,
  payoutSchedule: "request",
  customUnit: "",
};

function toBody(row: RewardSettingsRow): RewardSettingsBody {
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
    makeupWindow: row.makeup_window_days,
    retakeAssignments: row.retake_assignments !== 0,
    retakeQuizzes: row.retake_quizzes !== 0,
    retakeTests: row.retake_tests !== 0,
    windowFromDue: !!row.window_from_due,
    holdback: row.holdback,
    holdbackType: row.holdback_type ?? "amount",
    rewardType: row.reward_type,
    excellenceBonus: !!row.excellence_bonus,
    streakBonus: !!row.streak_bonus,
    payoutSchedule: row.payout_schedule,
    customUnit: row.custom_unit ?? "",
  };
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const user = await getSessionUser(context.env.DB, context.request);
  if (!user) return json({ error: "Not authenticated" }, 401);

  const row = await context.env.DB
    .prepare(
      `SELECT assignment_reward, quiz_reward, test_reward, assignment_penalty, quiz_penalty, test_penalty, missing_penalty, missing_forfeits, strict_retake_window, passing_threshold, makeup_window_days, retake_assignments, retake_quizzes, retake_tests, window_from_due, holdback, holdback_type, reward_type, excellence_bonus, streak_bonus, payout_schedule, custom_unit
       FROM reward_settings WHERE family_id = ?`,
    )
    .bind(user.familyId)
    .first<RewardSettingsRow>();

  return json(row ? toBody(row) : DEFAULT_SETTINGS, 200);
};

const REWARD_TYPES: RewardType[] = ["money", "screen", "points", "custom"];
const PAYOUT_SCHEDULES: PayoutSchedule[] = ["request", "monthly", "manual"];
const HOLDBACK_TYPES: HoldbackType[] = ["amount", "percent"];
const MAX_CUSTOM_UNIT = 20;

function isFiniteNonNegative(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= 0;
}

export const onRequestPut: PagesFunction<Env> = async (context) => {
  const user = await getSessionUser(context.env.DB, context.request);
  if (!user) return json({ error: "Not authenticated" }, 401);
  if (user.role !== "parent") return json({ error: "Only a parent can change reward settings" }, 403);

  let body: Partial<RewardSettingsBody>;
  try {
    body = await context.request.json();
  } catch {
    return json({ error: "Invalid request body" }, 400);
  }

  const {
    assignmentReward, testReward, passingThreshold, makeupWindow, holdback,
    rewardType, excellenceBonus, streakBonus, payoutSchedule,
  } = body;
  // Optional for older clients; blank means "units" on screen.
  const customUnit = (body.customUnit ?? "").toString().trim();

  // The quiz reward and the three penalties are newer than the original settings screen. A stale page that omits
  // them must not silently reset them, so fall back to what the family already has (or the defaults).
  const current = await context.env.DB
    .prepare("SELECT quiz_reward, assignment_penalty, quiz_penalty, test_penalty, missing_penalty, missing_forfeits, strict_retake_window, makeup_window_days, retake_assignments, retake_quizzes, retake_tests, window_from_due FROM reward_settings WHERE family_id = ?")
    .bind(user.familyId)
    .first<{ quiz_reward: number; assignment_penalty: number; quiz_penalty: number; test_penalty: number; missing_penalty: number; missing_forfeits: number; strict_retake_window: number;
      makeup_window_days: number; retake_assignments: number; retake_quizzes: number; retake_tests: number; window_from_due: number }>();
  const quizReward = body.quizReward ?? current?.quiz_reward ?? DEFAULT_SETTINGS.quizReward;
  const assignmentPenalty = body.assignmentPenalty ?? current?.assignment_penalty ?? DEFAULT_SETTINGS.assignmentPenalty;
  const quizPenalty = body.quizPenalty ?? current?.quiz_penalty ?? DEFAULT_SETTINGS.quizPenalty;
  const testPenalty = body.testPenalty ?? current?.test_penalty ?? DEFAULT_SETTINGS.testPenalty;
  const penalizeMissing = body.penalizeMissing ?? (current ? !!current.missing_penalty : DEFAULT_SETTINGS.penalizeMissing);
  const missingForfeits = body.missingForfeits ?? (current ? !!current.missing_forfeits : DEFAULT_SETTINGS.missingForfeits);
  const strictRetakeWindow = body.strictRetakeWindow ?? (current ? !!current.strict_retake_window : DEFAULT_SETTINGS.strictRetakeWindow);
  const retakeAssignments = body.retakeAssignments ?? (current ? current.retake_assignments !== 0 : DEFAULT_SETTINGS.retakeAssignments);
  const retakeQuizzes = body.retakeQuizzes ?? (current ? current.retake_quizzes !== 0 : DEFAULT_SETTINGS.retakeQuizzes);
  const retakeTests = body.retakeTests ?? (current ? current.retake_tests !== 0 : DEFAULT_SETTINGS.retakeTests);
  const windowFromDue = body.windowFromDue ?? (current ? !!current.window_from_due : DEFAULT_SETTINGS.windowFromDue);

  if (
    !isFiniteNonNegative(assignmentReward) ||
    !isFiniteNonNegative(testReward) ||
    !isFiniteNonNegative(quizReward) ||
    !isFiniteNonNegative(assignmentPenalty) ||
    !isFiniteNonNegative(quizPenalty) ||
    !isFiniteNonNegative(testPenalty) ||
    !isFiniteNonNegative(holdback) ||
    typeof passingThreshold !== "number" || !Number.isFinite(passingThreshold) || passingThreshold < 0 || passingThreshold > 100 ||
    typeof makeupWindow !== "number" || !Number.isInteger(makeupWindow) || makeupWindow < 0 ||
    typeof penalizeMissing !== "boolean" ||
    typeof missingForfeits !== "boolean" ||
    typeof strictRetakeWindow !== "boolean" ||
    typeof retakeAssignments !== "boolean" || typeof retakeQuizzes !== "boolean" || typeof retakeTests !== "boolean" ||
    typeof windowFromDue !== "boolean" ||
    !rewardType || !REWARD_TYPES.includes(rewardType) ||
    !payoutSchedule || !PAYOUT_SCHEDULES.includes(payoutSchedule) ||
    typeof excellenceBonus !== "boolean" ||
    typeof streakBonus !== "boolean"
  ) {
    return json({ error: "Invalid reward settings" }, 400);
  }
  if (customUnit.length > MAX_CUSTOM_UNIT) return json({ error: `The custom unit can be at most ${MAX_CUSTOM_UNIT} characters` }, 400);

  // Optional for older clients (a stale page open in a browser): when omitted, keep whatever the family already chose.
  let holdbackType = body.holdbackType;
  if (holdbackType === undefined) {
    const current = await context.env.DB
      .prepare("SELECT holdback_type FROM reward_settings WHERE family_id = ?")
      .bind(user.familyId)
      .first<{ holdback_type: HoldbackType }>();
    holdbackType = current?.holdback_type ?? "amount";
  }
  if (!HOLDBACK_TYPES.includes(holdbackType)) return json({ error: "Invalid holdback type" }, 400);
  if (holdbackType === "percent" && holdback > 100) return json({ error: "A percentage holdback can be at most 100" }, 400);

  await context.env.DB
    .prepare(
      `INSERT INTO reward_settings (family_id, assignment_reward, quiz_reward, test_reward, assignment_penalty, quiz_penalty, test_penalty, missing_penalty, missing_forfeits, strict_retake_window, passing_threshold, makeup_window_days, retake_assignments, retake_quizzes, retake_tests, window_from_due, holdback, holdback_type, reward_type, excellence_bonus, streak_bonus, payout_schedule, custom_unit, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(family_id) DO UPDATE SET
         assignment_reward = excluded.assignment_reward,
         quiz_reward = excluded.quiz_reward,
         test_reward = excluded.test_reward,
         assignment_penalty = excluded.assignment_penalty,
         quiz_penalty = excluded.quiz_penalty,
         test_penalty = excluded.test_penalty,
         missing_penalty = excluded.missing_penalty,
         missing_forfeits = excluded.missing_forfeits,
         strict_retake_window = excluded.strict_retake_window,
         passing_threshold = excluded.passing_threshold,
         makeup_window_days = excluded.makeup_window_days,
         retake_assignments = excluded.retake_assignments,
         retake_quizzes = excluded.retake_quizzes,
         retake_tests = excluded.retake_tests,
         window_from_due = excluded.window_from_due,
         holdback = excluded.holdback,
         holdback_type = excluded.holdback_type,
         reward_type = excluded.reward_type,
         excellence_bonus = excluded.excellence_bonus,
         streak_bonus = excluded.streak_bonus,
         payout_schedule = excluded.payout_schedule,
         custom_unit = excluded.custom_unit,
         updated_at = datetime('now')`,
    )
    .bind(
      user.familyId, assignmentReward, quizReward, testReward, assignmentPenalty, quizPenalty, testPenalty, penalizeMissing ? 1 : 0, missingForfeits ? 1 : 0, strictRetakeWindow ? 1 : 0, passingThreshold, makeupWindow,
      retakeAssignments ? 1 : 0, retakeQuizzes ? 1 : 0, retakeTests ? 1 : 0, windowFromDue ? 1 : 0, holdback, holdbackType,
      rewardType, excellenceBonus ? 1 : 0, streakBonus ? 1 : 0, payoutSchedule, customUnit,
    )
    .run();

  // Turning "missing work forfeits its reward" on covers work that is missing right now, too (it's what the parent
  // means: turning it in from here on shouldn't pay). Its ledger doesn't move: a hold only changes a passing grade.
  if (missingForfeits && !current?.missing_forfeits) {
    await context.env.DB
      .prepare(
        `UPDATE assignments SET reward_hold = 'forfeit', updated_at = datetime('now')
         WHERE family_id = ? AND status = 'missing' AND reward_hold IS NULL AND payout_id IS NULL AND history_only = 0 AND track_only = 0`,
      )
      .bind(user.familyId)
      .run();
  }

  // A change to the retake rules applies to open work right away, so the chips and "Retakes" list match the rules:
  // a kind of work switched off loses its low-grade windows; "from the due date" moves every window to due date + N.
  // Only the window moves, never money (a hold or the ledger doesn't depend on it). Paid, history and Track only work
  // are left alone. Counting from entry can't be redone after the fact, so turning it back on keeps today's dates.
  const retakeRulesChanged = !current ||
    current.retake_assignments !== (retakeAssignments ? 1 : 0) || current.retake_quizzes !== (retakeQuizzes ? 1 : 0) ||
    current.retake_tests !== (retakeTests ? 1 : 0) || current.window_from_due !== (windowFromDue ? 1 : 0) ||
    (windowFromDue && current.makeup_window_days !== makeupWindow);
  if (retakeRulesChanged) {
    const rules = { passingThreshold, makeupWindowDays: makeupWindow, retakeAssignments, retakeQuizzes, retakeTests, windowFromDue };
    const today = await familyToday(context.env.DB, user.familyId);
    const { results } = await context.env.DB
      .prepare(
        `SELECT id, type, status, grade, due_date, makeup_deadline, makeup_used, reward_override FROM assignments
         WHERE family_id = ? AND payout_id IS NULL AND history_only = 0 AND track_only = 0 AND status IN ('graded', 'missing')`,
      )
      .bind(user.familyId)
      .all<{ id: string; type: string; status: string; grade: number | null; due_date: string; makeup_deadline: string | null; makeup_used: number; reward_override: number | null }>();
    const updates = [];
    for (const r of results ?? []) {
      const next = makeupWindowFor({ deadline: r.makeup_deadline }, { type: r.type, status: r.status, grade: r.grade, dueDate: r.due_date, rewardOverride: r.reward_override }, rules, today);
      // Counting from entry: never open a window today for old work (same as turning retakes back on).
      if (!windowFromDue && r.makeup_deadline === null) continue;
      if (next.deadline === r.makeup_deadline) continue;
      updates.push(context.env.DB.prepare("UPDATE assignments SET makeup_deadline = ?, updated_at = datetime('now') WHERE id = ?").bind(next.deadline, r.id));
    }
    if (updates.length) await context.env.DB.batch(updates);
  }

  return json(
    { assignmentReward, quizReward, testReward, assignmentPenalty, quizPenalty, testPenalty, penalizeMissing, missingForfeits, strictRetakeWindow, passingThreshold, makeupWindow,
      retakeAssignments, retakeQuizzes, retakeTests, windowFromDue, holdback, holdbackType, rewardType, excellenceBonus, streakBonus, payoutSchedule, customUnit },
    200,
  );
};
