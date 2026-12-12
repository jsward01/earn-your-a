import { describe, expect, it } from "vitest";
import { ARCHIVE_ON_PAYOUT_WHERE, makeupWindowFor, nextMakeupState, nextRewardHold, rewardOverrideError } from "./assignments";

const NOW = "2026-03-10"; // the family's local day
const DAYS = 7;
const open = (deadline: string | null) => ({ deadline });

describe("nextMakeupState — the 1-week makeup window", () => {
  describe("opening the window", () => {
    it("a failing test opens a window N days out", () => {
      expect(nextMakeupState(open(null), "graded", 50, 70, DAYS, NOW)).toEqual({ deadline: "2026-03-17", used: 0 });
    });

    it("missing work opens a window too", () => {
      expect(nextMakeupState(open(null), "missing", null, 70, DAYS, NOW)).toEqual({ deadline: "2026-03-17", used: 0 });
    });

    it("honors the configured window length", () => {
      expect(nextMakeupState(open(null), "graded", 50, 70, 14, NOW).deadline).toBe("2026-03-24");
      expect(nextMakeupState(open(null), "graded", 50, 70, 1, NOW).deadline).toBe("2026-03-11");
    });

    it("counts from the family's own day, so a 7-day window never shows 8 days (Dec 11 evening in Denver = Dec 12 UTC)", () => {
      expect(nextMakeupState(open(null), "graded", 60, 70, DAYS, "2026-12-11").deadline).toBe("2026-12-18");
    });

    it("rolls over month boundaries", () => {
      expect(nextMakeupState(open(null), "graded", 0, 70, DAYS, "2026-03-28").deadline).toBe("2026-04-04");
    });

    it("69 opens a window but 70 does not (threshold is inclusive)", () => {
      expect(nextMakeupState(open(null), "graded", 69, 70, DAYS, NOW).deadline).toBe("2026-03-17");
      expect(nextMakeupState(open(null), "graded", 70, 70, DAYS, NOW).deadline).toBeNull();
    });

    it("respects a custom passing threshold", () => {
      expect(nextMakeupState(open(null), "graded", 75, 80, DAYS, NOW).deadline).toBe("2026-03-17");
      expect(nextMakeupState(open(null), "graded", 80, 80, DAYS, NOW).deadline).toBeNull();
    });
  });

  describe("retakes turned off (0-day window)", () => {
    it("failing or missing work opens no window", () => {
      expect(nextMakeupState(open(null), "graded", 50, 70, 0, NOW)).toEqual({ deadline: null, used: 0 });
      expect(nextMakeupState(open(null), "missing", null, 70, 0, NOW)).toEqual({ deadline: null, used: 0 });
    });

    it("a window opened before retakes were turned off keeps running", () => {
      expect(nextMakeupState(open("2026-03-15"), "graded", 50, 70, 0, NOW)).toEqual({ deadline: "2026-03-15", used: 0 });
    });
  });

  describe("no window when nothing is wrong", () => {
    it("pending work", () => {
      expect(nextMakeupState(open(null), "pending", null, 70, DAYS, NOW)).toEqual({ deadline: null, used: 0 });
    });

    it("a first-time pass never touches makeup", () => {
      expect(nextMakeupState(open(null), "graded", 95, 70, DAYS, NOW)).toEqual({ deadline: null, used: 0 });
    });

    it("graded with no grade entered", () => {
      expect(nextMakeupState(open(null), "graded", null, 70, DAYS, NOW)).toEqual({ deadline: null, used: 0 });
    });
  });

  describe("the deadline is fixed once opened", () => {
    it("re-grading another failing score does not push the deadline out", () => {
      const later = "2026-03-14";
      expect(nextMakeupState(open("2026-03-17"), "graded", 40, 70, DAYS, later)).toEqual({ deadline: "2026-03-17", used: 0 });
    });

    it("missing -> failing grade keeps the original deadline", () => {
      expect(nextMakeupState(open("2026-03-17"), "graded", 55, 70, DAYS, NOW).deadline).toBe("2026-03-17");
    });

    it("failing -> missing keeps the original deadline", () => {
      expect(nextMakeupState(open("2026-03-17"), "missing", null, 70, DAYS, NOW).deadline).toBe("2026-03-17");
    });
  });

  describe("passing a retake", () => {
    it("clears the deadline and marks the makeup as used", () => {
      expect(nextMakeupState(open("2026-03-17"), "graded", 85, 70, DAYS, NOW)).toEqual({ deadline: null, used: 1 });
    });

    it("exactly at the threshold counts as passing", () => {
      expect(nextMakeupState(open("2026-03-17"), "graded", 70, 70, DAYS, NOW)).toEqual({ deadline: null, used: 1 });
    });

    // QUIRK (documented, not endorsed): `used` is computed from the deadline on the row being edited, and a
    // passed retake has already cleared it. So the next save of that same assignment (even just a title
    // change) recomputes used = 0, and the "makeup used" flag is lost.
    it("loses the 'used' flag on the next edit after a passed retake", () => {
      const afterPass = nextMakeupState(open("2026-03-17"), "graded", 85, 70, DAYS, NOW);
      expect(afterPass.used).toBe(1);
      expect(nextMakeupState({ deadline: afterPass.deadline }, "graded", 85, 70, DAYS, NOW).used).toBe(0);
    });
  });

  it("failing again after a pass opens a brand-new window (no lock-in tracking today)", () => {
    // Pass clears the deadline; a later failing edit therefore starts a fresh window from 'now'.
    const afterPass = nextMakeupState(open("2026-03-17"), "graded", 85, 70, DAYS, NOW);
    const failedAgain = nextMakeupState(afterPass, "graded", 40, 70, DAYS, "2026-03-12");
    expect(failedAgain.deadline).toBe("2026-03-19");
  });

  // "After 1 week the penalty locks in permanently" is now enforced by payouts, not by this function: paying out
  // archives finished work (except items whose makeup window is still open) and archived work can't be edited.
  // See ARCHIVE_ON_PAYOUT_WHERE in assignments.ts and the payout-archive checks in CLAUDE.md.
});

describe("ARCHIVE_ON_PAYOUT_WHERE", () => {
  it("never sweeps history work into a payout", () => {
    expect(ARCHIVE_ON_PAYOUT_WHERE).toContain("history_only = 0");
  });
});

describe("nextRewardHold — missing work forfeits, retakes only count inside the window", () => {
  const ON = { missingForfeits: true, strictRetakeWindow: true, passingThreshold: 70 };
  const OFF = { missingForfeits: false, strictRetakeWindow: false, passingThreshold: 70 };
  const TODAY = "2026-03-10";
  const base = { current: null, exempt: false, today: TODAY } as const;
  const graded = (grade: number) => ({ status: "graded" as const, grade });
  const failedWith = (makeupDeadline: string | null) => ({ status: "graded" as const, grade: 50, makeupDeadline });

  it("marking work missing forfeits it (switch on), and nothing happens with the switch off", () => {
    const before = { status: "pending" as const, grade: null, makeupDeadline: null };
    expect(nextRewardHold({ ...base, before, after: { status: "missing", grade: null }, settings: ON })).toBe("forfeit");
    expect(nextRewardHold({ ...base, before, after: { status: "missing", grade: null }, settings: OFF })).toBeNull();
  });

  it("turning in missing work keeps the forfeit, even if it had none yet (missing before the switch went on)", () => {
    const before = { status: "missing" as const, grade: null, makeupDeadline: "2026-03-12" };
    expect(nextRewardHold({ ...base, current: "forfeit", before, after: graded(100), settings: ON })).toBe("forfeit");
    expect(nextRewardHold({ ...base, before, after: graded(100), settings: ON })).toBe("forfeit");
    // A hold, once set, stays even after the switch is turned off.
    expect(nextRewardHold({ ...base, current: "forfeit", before, after: graded(100), settings: OFF })).toBe("forfeit");
  });

  it("a school Late flag forfeits on creation or edit", () => {
    expect(nextRewardHold({ ...base, before: null, after: graded(95), late: true, settings: ON })).toBe("forfeit");
    expect(nextRewardHold({ ...base, before: null, after: graded(95), late: true, settings: OFF })).toBeNull();
    expect(nextRewardHold({ ...base, before: null, after: graded(95), settings: ON })).toBeNull();
  });

  it("a passing retake after the window closed keeps the penalty", () => {
    expect(nextRewardHold({ ...base, before: failedWith("2026-03-09"), after: graded(85), settings: ON })).toBe("late_retake");
    // On the last day of the window it still counts.
    expect(nextRewardHold({ ...base, before: failedWith("2026-03-10"), after: graded(85), settings: ON })).toBeNull();
    expect(nextRewardHold({ ...base, before: failedWith("2026-03-09"), after: graded(85), settings: OFF })).toBeNull();
    // A late retake that still fails changes nothing (the penalty is there anyway).
    expect(nextRewardHold({ ...base, before: failedWith("2026-03-09"), after: graded(60), settings: ON })).toBeNull();
    // No window ever opened (retakes off): a correction, not a retake.
    expect(nextRewardHold({ ...base, before: failedWith(null), after: graded(85), settings: ON })).toBeNull();
  });

  it("a late retake outranks a forfeit", () => {
    expect(nextRewardHold({ ...base, current: "forfeit", before: failedWith("2026-03-01"), after: graded(85), settings: ON })).toBe("late_retake");
  });

  it("a parent's explicit choice wins, including clearing it", () => {
    const before = { status: "missing" as const, grade: null, makeupDeadline: "2026-03-12" };
    expect(nextRewardHold({ ...base, current: "forfeit", before, after: graded(100), explicit: null, settings: ON })).toBeNull();
    expect(nextRewardHold({ ...base, before: null, after: graded(100), explicit: "forfeit", settings: OFF })).toBe("forfeit");
  });

  it("history and Track only work keep what they had", () => {
    const before = { status: "pending" as const, grade: null, makeupDeadline: null };
    expect(nextRewardHold({ ...base, exempt: true, before, after: { status: "missing", grade: null }, settings: ON })).toBeNull();
  });
});

describe("rewardOverrideError", () => {
  it("accepts any amount within the typo guard, and null/undefined", () => {
    for (const v of [null, undefined, 0, 5, -5, 2.5, 10000, -10000]) expect(rewardOverrideError(v)).toBeNull();
  });
  it("rejects non-numbers and huge amounts", () => {
    for (const v of ["5", NaN, Infinity, 10000.01, -20000, true]) expect(rewardOverrideError(v)).not.toBeNull();
  });
});

describe("makeupWindowFor — the family's retake rules", () => {
  const RULES = { passingThreshold: 70, makeupWindowDays: 7, retakeAssignments: true, retakeQuizzes: true, retakeTests: true, windowFromDue: false };
  const item = (o: Partial<{ type: string; status: string; grade: number | null; dueDate: string; rewardOverride: number | null }> = {}) =>
    ({ type: "quiz", status: "graded", grade: 50, dueDate: "2026-12-01", rewardOverride: null, ...o });
  const TODAY = "2026-12-11";

  it("defaults behave exactly like before: opens from today and stays put", () => {
    expect(makeupWindowFor({ deadline: null }, item(), RULES, TODAY)).toEqual({ deadline: "2026-12-18", used: 0 });
    expect(makeupWindowFor({ deadline: "2026-12-15" }, item(), RULES, TODAY)).toEqual({ deadline: "2026-12-15", used: 0 });
  });

  it("a kind of work switched off gets no window for a low grade", () => {
    const off = { ...RULES, retakeAssignments: false };
    expect(makeupWindowFor({ deadline: null }, item({ type: "assignment" }), off, TODAY).deadline).toBeNull();
    expect(makeupWindowFor({ deadline: "2026-12-15" }, item({ type: "assignment" }), off, TODAY).deadline).toBeNull();
    expect(makeupWindowFor({ deadline: null }, item({ type: "quiz" }), off, TODAY).deadline).toBe("2026-12-18");
  });

  it("missing work still gets its window even when low-grade retakes are off for its kind", () => {
    const off = { ...RULES, retakeAssignments: false };
    expect(makeupWindowFor({ deadline: null }, item({ type: "assignment", status: "missing", grade: null }), off, TODAY).deadline).toBe("2026-12-18");
  });

  it("from the due date: due date + N days, even when that's already over", () => {
    const due = { ...RULES, windowFromDue: true };
    expect(makeupWindowFor({ deadline: null }, item({ dueDate: "2026-12-07" }), due, TODAY).deadline).toBe("2026-12-14");
    expect(makeupWindowFor({ deadline: null }, item({ dueDate: "2026-11-18" }), due, TODAY).deadline).toBe("2026-11-25");
    // re-worked out from the due date, not kept
    expect(makeupWindowFor({ deadline: "2026-12-19" }, item({ dueDate: "2026-12-07" }), due, TODAY).deadline).toBe("2026-12-14");
  });

  it("from the due date with retakes off: no new window, an open one keeps running", () => {
    const due = { ...RULES, windowFromDue: true, makeupWindowDays: 0 };
    expect(makeupWindowFor({ deadline: null }, item(), due, TODAY).deadline).toBeNull();
    expect(makeupWindowFor({ deadline: "2026-12-15" }, item(), due, TODAY).deadline).toBe("2026-12-15");
  });

  it("a reward set by hand has no window", () => {
    expect(makeupWindowFor({ deadline: "2026-12-16" }, item({ rewardOverride: -20 }), RULES, TODAY)).toEqual({ deadline: null, used: 0 });
  });

  it("a passing retake closes the window and marks it used", () => {
    expect(makeupWindowFor({ deadline: "2026-12-15" }, item({ grade: 85 }), RULES, TODAY)).toEqual({ deadline: null, used: 1 });
  });
});
