import type { Assignment, AssignmentType, RewardHold } from "../../types";
import { classKey, importKey, normalize } from "./normalize";
import type { ImportedItem } from "./types";
import { penaltyAmountFor, rewardAmountFor, type RewardRules } from "../rewards";

export type PlanKind = "new" | "update" | "unchanged" | "locked" | "ignored" | "excluded";

export interface PlanRow {
  item: ImportedItem;
  kind: PlanKind;
  /** The app's existing assignment, when one matched. */
  existing: Assignment | null;
  /** Type to save with: the existing item's type, or a guess from the name for new work (the parent can change it). */
  type: AssignmentType;
  /** Pre-ticked on the checklist. */
  selected: boolean;
  /** Plain-words explanation shown on the row. */
  note: string;
  /** For new work: an app item in the same class with a near-identical title (likely the same assignment). */
  similar?: Assignment;
  /** For ignored rows: the saved ignore entry, so it can be undone. */
  ignoreId?: string;
  /** New work due before the student's rewards started: it will be saved as history (recorded, $0). */
  history?: boolean;
  /** Saved as Track only: new work in a Track only class, or existing work already marked that way ($0). */
  trackOnly?: boolean;
}

/** A class's import setting by its key (`classKey`); classes not listed pay as normal. */
export type ClassModes = Record<string, "track" | "leave_out">;

/** A saved "ignore this on future imports" entry, matched by normalized class + title. */
export interface IgnoreKey {
  id: string;
  classKey: string;
  titleKey: string;
}

/** Guess the kind of work from its name: Campus has no type field, but names often say TEST or QUIZ. */
export function guessType(title: string): AssignmentType {
  const t = normalize(title);
  if (/\b(test|exam|midterm|final)s?\b/.test(t) && !/\bstudy guide\b|\breview\b|\bpractice\b|\bpre-?test\b/.test(t)) return "test";
  if (/\bquiz(zes)?\b/.test(t) && !/\bquizlet\b/.test(t)) return "quiz";
  return "assignment";
}

function describe(a: Assignment): string {
  if (a.status === "graded") return `${a.grade}%`;
  return a.status; // "missing" | "pending"
}

/**
 * Compare imported items with the student's assignments (matched by class + title, ignoring case and punctuation).
 * Only items that would actually change something are pre-ticked.
 */
export function buildPlan(
  items: ImportedItem[],
  assignments: Assignment[],
  ignores: IgnoreKey[] = [],
  rewardsStart: string | null = null,
  classModes: ClassModes = {},
): PlanRow[] {
  const ignored = new Map(ignores.map(i => [`${i.classKey}\u0000${i.titleKey}`, i.id]));
  const byKey = new Map<string, Assignment>();
  for (const a of assignments) {
    const key = importKey(a.subject, a.title);
    if (!byKey.has(key)) byKey.set(key, a);
  }

  const rows = items.map((item): PlanRow => {
    const existing = byKey.get(importKey(item.className, item.title)) ?? null;
    // A class left out of imports: nothing in it is added or changed, whether or not the app already has it.
    const mode = classModes[classKey(item.className)];
    if (mode === "leave_out") {
      return { item, kind: "excluded", existing, type: existing?.type ?? guessType(item.title), selected: false, note: "This class is left out of imports" };
    }
    const row = planRow(item, existing, mode === "track");
    return existing ? { ...row, trackOnly: existing.trackOnly || undefined } : row.kind === "new" && mode === "track" ? { ...row, trackOnly: true } : row;
  });

  function planRow(item: ImportedItem, existing: Assignment | null, trackClass: boolean): PlanRow {
    const incoming = item.status === "graded" ? `${item.grade}%` : item.status;

    if (!existing) {
      const ignoreId = ignored.get(importKey(item.className, item.title));
      if (ignoreId) {
        return { item, kind: "ignored", existing, type: guessType(item.title), selected: false, note: "You chose to ignore this one", ignoreId };
      }
      // The server decides this from the due date when it saves; shown here so the parent knows what to expect.
      // (No date = saved as due today, which is never before the start.)
      if (trackClass) {
        return { item, kind: "new", existing, type: guessType(item.title), selected: true, note: "Not in the app yet — Track only class (counts in averages, $0)" };
      }
      if (rewardsStart && item.date && item.date < rewardsStart) {
        return { item, kind: "new", existing, type: guessType(item.title), selected: true, history: true, note: "Before rewards started — saved as history (counts in averages, $0)" };
      }
      const note = item.status === "pending" ? "Not in the app yet — no score yet, so it's added as upcoming work" : "Not in the app yet";
      return { item, kind: "new", existing, type: guessType(item.title), selected: true, note };
    }
    // No score in the school system yet: never touches what the app already has.
    if (item.status === "pending") {
      return { item, kind: "unchanged", existing, type: existing.type, selected: false, note: "Already in the app; no score yet" };
    }
    const same = existing.status === item.status && (item.status === "missing" || existing.grade === item.grade);
    if (same) return { item, kind: "unchanged", existing, type: existing.type, selected: false, note: "Already up to date" };
    if (existing.payoutId) {
      return {
        item, kind: "locked", existing, type: existing.type, selected: false,
        note: `Paid out at ${describe(existing)} — Campus now says ${incoming}. Use ± Adjust on the Balance page to correct it.`,
      };
    }
    // Campus saying "missing" about something the app already has a grade for is usually an old notification.
    if (item.status === "missing" && existing.status === "graded") {
      return {
        item, kind: "update", existing, type: existing.type, selected: false,
        note: `The app has ${describe(existing)}; Campus flagged it missing. Probably an older notice — tick it only if it's really missing.`,
      };
    }
    return { item, kind: "update", existing, type: existing.type, selected: true, note: `${describe(existing)} → ${incoming}` };
  }

  // New work whose title nearly matches an unmatched app item in the same class ("Daniel el Detective" vs
  // "Daniel el Detective - Reading Assessment") is probably the same assignment under a slightly different name.
  // Leave it unticked so it can't pay twice.
  const matched = new Set(rows.flatMap(r => (r.existing ? [r.existing.id] : [])));
  for (const r of rows) {
    if (r.kind !== "new") continue;
    const similar = assignments.find(a => !matched.has(a.id) && nearTitle(a, r.item.className, r.item.title));
    if (!similar) continue;
    matched.add(similar.id);
    r.similar = similar;
    r.selected = false;
    r.note = `Might be “${similar.title}” already in the app (${describe(similar)}). Tick only if it's a different assignment.`;
  }
  return rows;
}

/** Same class, and one title starts with the other (ignoring case/punctuation), with at least 5 characters in common. */
function nearTitle(a: Assignment, className: string, title: string): boolean {
  if (normalize(a.subject) !== normalize(className)) return false;
  const x = normalize(a.title), y = normalize(title);
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 5 && short !== long && long.startsWith(short) && /[\s\-:(]/.test(long[short.length] ?? "");
}

/**
 * App work that a complete list doesn't mention (graded or missing only — upcoming work the student added may not be
 * posted yet). Worth a look: renamed, dropped, or entered by mistake.
 */
export function notInList(rows: PlanRow[], assignments: Assignment[]): Assignment[] {
  const seen = new Set(rows.flatMap(r => [r.existing?.id, r.similar?.id]).filter(Boolean));
  return assignments.filter(a => a.status !== "pending" && !seen.has(a.id));
}

/**
 * The reward hold a row would end up with once saved — the browser's copy of the server's nextRewardHold
 * (functions/_lib/assignments.ts), for the estimate only; the server decides for real on save.
 */
export function importHold(r: PlanRow, rules: RewardRules): RewardHold | null {
  const ex = r.existing;
  const pass = rules.passingThreshold;
  if (ex?.rewardHold === "late_retake") return "late_retake";
  if (
    rules.strictRetakeWindow && ex && ex.status === "graded" && ex.grade !== null && ex.grade < pass && ex.daysLeft !== null && ex.daysLeft < 0 &&
    r.item.status === "graded" && r.item.grade !== null && r.item.grade >= pass
  ) {
    return "late_retake";
  }
  if (ex?.rewardHold) return ex.rewardHold;
  if (rules.missingForfeits && (r.item.flags.includes("late") || r.item.status === "missing" || ex?.status === "missing")) return "forfeit";
  return null;
}

/** What a row would add to the balance, priced at today's rates (the server does the real pricing on save). */
export function estimateDelta(r: PlanRow, rules: RewardRules): number {
  if (r.kind === "excluded" || r.kind === "ignored") return 0;
  const hold = importHold(r, rules);
  const after =
    r.history || r.trackOnly || r.existing?.historyOnly || r.existing?.trackOnly
      ? 0
      : r.item.status === "missing"
        ? rules.penalizeMissing && penaltyAmountFor(r.type, rules) > 0 ? -penaltyAmountFor(r.type, rules) : 0
      : r.item.status !== "graded" || r.item.grade === null
        ? 0
        : r.item.grade >= rules.passingThreshold
        ? hold === "forfeit" ? 0 : hold === "late_retake" ? -penaltyAmountFor(r.type, rules) : rewardAmountFor(r.type, rules)
        : -penaltyAmountFor(r.type, rules);
  return after - (r.existing?.recordedReward ?? 0);
}

/** The classes in a list, with how many of its items each has (for the Pays / Track only / Leave out chips). */
export function classCounts(items: ImportedItem[]): { className: string; count: number }[] {
  const counts = new Map<string, { className: string; count: number }>();
  for (const item of items) {
    const key = classKey(item.className);
    const entry = counts.get(key) ?? { className: item.className, count: 0 };
    entry.count++;
    counts.set(key, entry);
  }
  return [...counts.values()].sort((a, b) => a.className.localeCompare(b.className));
}

/** Known class names for the parser: whatever subjects the student's work already uses. */
export function knownClasses(assignments: Assignment[]): string[] {
  return [...new Set(assignments.map(a => a.subject))];
}
