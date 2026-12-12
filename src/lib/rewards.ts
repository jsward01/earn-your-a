import type { Assignment, AssignmentType, RewardSettings, RewardStatus } from "../types";

/** The family's house defaults. The server falls back to the same numbers when a family has no saved row. */
export const DEFAULT_REWARD_SETTINGS: RewardSettings = {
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
  customUnit: "",
  excellenceBonus: true,
  streakBonus: true,
  payoutSchedule: "request",
};

/** How an amount is written: which kind of reward, and (for "custom") the family's own word for it. */
export type RewardFormat = Pick<RewardSettings, "rewardType" | "customUnit">;

/** What an item pays and what counts as passing, plus how to write the amount. */
export type RewardRules = Pick<
  RewardSettings,
  "assignmentReward" | "quizReward" | "testReward" | "assignmentPenalty" | "quizPenalty" | "testPenalty" | "penalizeMissing" | "missingForfeits" | "strictRetakeWindow" | "passingThreshold" | "rewardType" | "customUnit"
>;

export const HOUSE_RULES: RewardRules = {
  assignmentReward: DEFAULT_REWARD_SETTINGS.assignmentReward,
  quizReward: DEFAULT_REWARD_SETTINGS.quizReward,
  testReward: DEFAULT_REWARD_SETTINGS.testReward,
  assignmentPenalty: DEFAULT_REWARD_SETTINGS.assignmentPenalty,
  quizPenalty: DEFAULT_REWARD_SETTINGS.quizPenalty,
  testPenalty: DEFAULT_REWARD_SETTINGS.testPenalty,
  penalizeMissing: DEFAULT_REWARD_SETTINGS.penalizeMissing,
  missingForfeits: DEFAULT_REWARD_SETTINGS.missingForfeits,
  strictRetakeWindow: DEFAULT_REWARD_SETTINGS.strictRetakeWindow,
  passingThreshold: DEFAULT_REWARD_SETTINGS.passingThreshold,
  rewardType: DEFAULT_REWARD_SETTINGS.rewardType,
  customUnit: DEFAULT_REWARD_SETTINGS.customUnit,
};

/** What a passing item of this type pays: assignments, quizzes and tests each have their own amount. */
export function rewardAmountFor(type: AssignmentType, rules: RewardRules): number {
  return type === "assignment" ? rules.assignmentReward : type === "quiz" ? rules.quizReward : rules.testReward;
}

/** What finishing below the pass mark costs for this type (0 = no penalty). */
export function penaltyAmountFor(type: AssignmentType, rules: RewardRules): number {
  return type === "assignment" ? rules.assignmentPenalty : type === "quiz" ? rules.quizPenalty : rules.testPenalty;
}

/** The unit word for non-money rewards: "min", "pts", or the family's own word. Money has none (it's a "$" prefix). */
export function unitWord(fmt: RewardFormat, amount = 2): string {
  switch (fmt.rewardType) {
    case "screen": return "min";
    case "points": return amount === 1 ? "pt" : "pts";
    case "custom": return fmt.customUnit.trim() || "units";
    default: return "";
  }
}

export interface FormatOptions {
  /** Always show "+" for gains ("-" for losses shows either way). */
  signed?: boolean;
  /** Whole amounts without decimals ("$3" not "$3.00"). Ignored for non-money rewards, which are always trimmed. */
  short?: boolean;
}

/**
 * Write an amount in the family's reward unit:
 *   money "$5.00" · screen time "30 min" · points "5 pts" · custom "5 stars".
 * Amounts are rounded to cents first so float noise (0.1 + 0.2) never shows up on screen.
 */
export function formatAmount(amount: number, fmt: RewardFormat, opts: FormatOptions = {}): string {
  const rounded = Math.round(amount * 100) / 100;
  const abs = Math.abs(rounded);
  const sign = rounded < 0 ? "-" : opts.signed && rounded > 0 ? "+" : "";

  if (fmt.rewardType === "money") {
    return `${sign}$${opts.short && Number.isInteger(abs) ? abs : abs.toFixed(2)}`;
  }
  const num = Number.isInteger(abs) ? String(abs) : abs.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  return `${sign}${num} ${unitWord(fmt, abs)}`;
}

/**
 * What ungraded work could earn: null for history and Track only work, which never earn anything; 0 for work whose
 * reward is forfeited (it was missing or late); minus the penalty for a retake that came after its window closed.
 */
export function potentialReward(a: Pick<Assignment, "type" | "historyOnly" | "trackOnly" | "rewardHold">, rules: RewardRules): number | null {
  if (a.historyOnly || a.trackOnly) return null;
  if (a.rewardHold === "forfeit") return 0;
  if (a.rewardHold === "late_retake") return -penaltyAmountFor(a.type, rules);
  return rewardAmountFor(a.type, rules);
}

/** A short reason for a reward hold, for labels ("" when there is none). */
export function holdLabel(a: Pick<Assignment, "rewardHold">): string {
  return a.rewardHold === "forfeit" ? "No reward (was missing or late)" : a.rewardHold === "late_retake" ? "Retaken too late" : "";
}

/**
 * House reward rules (amounts, penalties and pass mark come from the family's Settings; the defaults are
 * $3 assignment / $10 quiz / $20 test, 70% to pass, and a penalty of $0 / $10 / $20):
 * - At or above the pass mark: +the reward for that kind of work.
 * - Below it: -the penalty for that kind of work (reversible via the makeup window). Regular assignments default to a
 *   $0 penalty, i.e. they simply earn nothing.
 * - Missing work earns nothing and costs nothing, unless the family turned on penalizeMissing: then it costs the same as
 *   a failing grade of its type.
 * - A reward hold changes only a passing grade: "forfeit" pays nothing, "late_retake" keeps the penalty.
 *
 * Graded items that carry `recordedReward` (everything from the API) use that instead of the rules below; the rules
 * still drive previews and anything not yet recorded.
 *
 * This is the UI's copy of the rules; the ledger's copy is `computeAssignmentReward` in
 * functions/_lib/rewards.ts. functions/_lib/rewards.parity.test.ts keeps the two in agreement.
 */
export function getRewardStatus(a: Assignment, rules: RewardRules = HOUSE_RULES): RewardStatus {
  const { type, status, grade, daysLeft } = a;
  // A parent's hand-set amount wins over every rule (matches the server).
  if (a.rewardOverride !== undefined && a.rewardOverride !== null) {
    const amount = a.recordedReward !== undefined ? a.recordedReward ?? 0 : a.rewardOverride;
    const text = amount === 0 ? formatAmount(0, rules) : formatAmount(amount, rules, { signed: true });
    return { earned: amount, label: `${text} · set by parent`, color: amount > 0 ? "text-green-500" : amount < 0 ? "text-red-500" : "text-gray-400" };
  }
  const passed = grade !== null && grade >= rules.passingThreshold;
  const gain = (n: number) => formatAmount(n, rules, { signed: true });
  const makeup = (n: number) => (daysLeft !== null && daysLeft > 0 ? `${formatAmount(n, rules)} (Makeup Available)` : formatAmount(n, rules));
  const penaltyColor = daysLeft !== null && daysLeft > 0 ? "text-orange-500" : "text-red-500";

  // Work from before the student's rewards started: shown for the record, never priced (matches the server).
  if (a.historyOnly) {
    if (status === "pending") return { earned: null, label: "Pending", color: "text-gray-400" };
    return { earned: 0, label: status === "missing" ? "Missing · no reward" : "History · no reward", color: "text-gray-400" };
  }
  // Work in a Track only class: graded and averaged, never priced (matches the server).
  if (a.trackOnly) {
    // Worded so it still reads as work that matters (it counts toward the grade), not as "doesn't count".
    if (status === "pending") return { earned: null, label: "Pending · Tracking only", color: "text-gray-400" };
    return { earned: 0, label: status === "missing" ? "Missing · Tracking only" : "Tracking only", color: status === "missing" ? "text-red-500" : "text-gray-400" };
  }
  if (status === "missing") {
    // Like graded cards, prefer what the ledger recorded (the setting may have changed since it was marked missing).
    const amount = a.recordedReward !== undefined
      ? a.recordedReward ?? 0
      : rules.penalizeMissing && penaltyAmountFor(type, rules) > 0 ? -penaltyAmountFor(type, rules) : 0;
    if (amount < 0) return { earned: amount, label: `Missing · ${makeup(amount)}`, color: "text-red-500" };
    return { earned: 0, label: "Missing", color: "text-red-500" };
  }
  if (status === "pending") return { earned: null, label: "Pending", color: "text-gray-400" };

  // A passing grade under a reward hold: the reason goes on the label so "$0" or a penalty on a passing grade makes sense.
  const held = passed ? holdLabel(a) : "";
  if (held) {
    const amount = a.recordedReward !== undefined ? a.recordedReward ?? 0 : potentialReward(a, rules) ?? 0;
    return { earned: amount, label: amount === 0 ? held : `${formatAmount(amount, rules)} · ${held}`, color: amount < 0 ? "text-red-500" : "text-gray-400" };
  }

  // Graded work shows what the ledger actually recorded, so a card can never disagree with the reward it earned —
  // even after the family changes its reward amounts or pass mark (the ledger is history; it isn't re-priced).
  if (a.recordedReward !== undefined) {
    const amount = a.recordedReward ?? 0;
    if (amount > 0) return { earned: amount, label: gain(amount), color: "text-green-500" };
    if (amount < 0) return { earned: amount, label: makeup(amount), color: penaltyColor };
    return { earned: 0, label: formatAmount(0, rules), color: "text-gray-400" };
  }

  const reward = rewardAmountFor(type, rules);
  const penalty = penaltyAmountFor(type, rules);
  if (passed) return { earned: reward, label: gain(reward), color: "text-green-500" };
  if (penalty > 0) return { earned: -penalty, label: makeup(-penalty), color: penaltyColor };
  return { earned: 0, label: formatAmount(0, rules), color: "text-gray-400" };
}
