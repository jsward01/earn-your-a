import { describe, expect, it } from "vitest";
import { familyTime, recipientsFrom, securityEmail } from "./securityAlerts";

const MONEY = { rewardType: "money" as const, customUnit: "" };

describe("recipientsFrom — every parent, login email and alert address", () => {
  it("sends to both addresses, de-duplicated case-insensitively, skipping non-addresses", () => {
    const out = recipientsFrom([
      { id: "p1", email: "Pat@Example.com", email_addr: "pat@example.com" },
      { id: "p2", email: "not-an-email", email_addr: "alex@work.test" },
      { id: "p3", email: "sam@home.test", email_addr: null },
    ]);
    expect(out).toEqual([
      { userId: "p1", address: "Pat@Example.com" },
      { userId: "p2", address: "alex@work.test" },
      { userId: "p3", address: "sam@home.test" },
    ]);
  });
  it("adds the old address when an alert address was changed", () => {
    const out = recipientsFrom([{ id: "p1", email: "pat@example.com", email_addr: "kid@evil.test" }], [{ userId: "p1", address: "pat@old.test" }]);
    expect(out.map(r => r.address)).toEqual(["pat@example.com", "kid@evil.test", "pat@old.test"]);
  });
});

describe("securityEmail", () => {
  const when = "Fri, Dec 11, 7:56 PM";
  it("a hand-set reward names who, what, and the before → after", () => {
    const e = securityEmail({ kind: "reward_override", actorName: "Pat", studentName: "Sam", title: "HW 1", before: 3, after: 50, when }, MONEY);
    expect(e.subject).toBe("Earn Your A: Pat set a reward by hand");
    expect(e.text).toContain("Pat set the reward for “HW 1” (Sam) by hand: +$3.00 → +$50.00.");
    expect(e.text).toContain(when);
    expect(e.text).toContain("Wasn't you?");
    expect(e.text).toContain("account security email");
  });
  it("back to the rules", () => {
    const e = securityEmail({ kind: "reward_override", actorName: "Pat", studentName: "Sam", title: "HW 1", before: 50, after: 3, when }, MONEY);
    expect(e.text).toContain("set the reward"); // after is a number: still "set by hand" wording
    const back = securityEmail({ kind: "reward_override", actorName: "Pat", studentName: "Sam", title: "HW 1", before: 50, after: null, when }, MONEY);
    expect(back.subject).toBe("Earn Your A: Pat removed a hand-set reward");
  });
  it("an adjustment shows the amount, reason and new balance", () => {
    const e = securityEmail({ kind: "adjustment", actorName: "Pat", studentName: "Sam", amount: 20, reason: "Bonus", balance: 70, when }, MONEY);
    expect(e.subject).toBe("Earn Your A: Pat adjusted Sam's balance by +$20.00");
    expect(e.text).toContain("“Bonus”. The balance is now $70.00.");
  });
  it("an alert address change shows old and new, or a removal", () => {
    const e = securityEmail({ kind: "alert_address", actorName: "Pat", before: "pat@old.test", after: "kid@evil.test", when }, MONEY);
    expect(e.text).toContain("changed the alert email address from pat@old.test to kid@evil.test");
    const gone = securityEmail({ kind: "alert_address", actorName: "Pat", before: "pat@old.test", after: null, when }, MONEY);
    expect(gone.text).toContain("removed the alert email address (was pat@old.test)");
  });
  it("uses the family's reward unit and escapes HTML", () => {
    const e = securityEmail({ kind: "adjustment", actorName: "<b>Pat</b>", studentName: "Sam", amount: 30, reason: "x", balance: 30, when }, { rewardType: "screen", customUnit: "" });
    expect(e.text).toContain("+30 min");
    expect(e.html).not.toContain("<b>Pat</b>");
  });
});

describe("familyTime", () => {
  it("formats in the family's timezone, falling back on a bad one", () => {
    const d = new Date("2026-12-12T02:56:00Z");
    expect(familyTime(d, "America/Denver")).toBe("Fri, Dec 11, 7:56 PM");
    expect(familyTime(d, "Not/AZone")).toBe("Fri, Dec 11, 7:56 PM");
  });
});

describe("securityEmail — admin and password changes", () => {
  const when = "Fri, Dec 11, 7:56 PM";
  it("granting admin explains what admins can do", () => {
    const e = securityEmail({ kind: "admin_change", actorName: "Pat", targetName: "Quinn", admin: true, self: false, when }, MONEY);
    expect(e.subject).toBe("Earn Your A: Quinn is now an admin");
    expect(e.text).toContain("Pat made Quinn an admin. Admins can set rewards by hand");
  });
  it("removing admin, someone else's or your own", () => {
    expect(securityEmail({ kind: "admin_change", actorName: "Pat", targetName: "Quinn", admin: false, self: false, when }, MONEY).subject).toBe("Earn Your A: Quinn is no longer an admin");
    const self = securityEmail({ kind: "admin_change", actorName: "Pat", targetName: "Pat", admin: false, self: true, when }, MONEY);
    expect(self.subject).toBe("Earn Your A: Pat is no longer an admin");
    expect(self.text).toContain("Pat stopped being an admin.");
  });
  it("a parent's password reset", () => {
    const e = securityEmail({ kind: "password_reset", actorName: "Pat", targetName: "Quinn", when }, MONEY);
    expect(e.subject).toBe("Earn Your A: Pat reset Quinn's password");
  });
});
