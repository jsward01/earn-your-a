/**
 * Account security emails: sent to EVERY parent in the family the moment something money- or alert-related is changed
 * by hand, so a parent finds out even if someone else is using their login (e.g. a student who learned the password).
 *
 * - They ignore the alert settings (on/off, switches, quiet hours): turning alerts off can't hide them.
 * - Each parent gets them at their login email (which can't be changed in the app) AND their alert address, when
 *   those differ. When an alert address is changed, the old address gets one too.
 * - Sent in the background (context.waitUntil) so saving never waits on the email service; logged in email_log as
 *   kind 'security'.
 */
import { render, type Email } from "./emailAlerts";
import { isEmailAddress } from "./notificationSettings";
import { sendEmail } from "./resend";
import { formatAmount, type RewardFormat } from "../../src/lib/rewards";

const FOOTER =
  "This is an account security email. Every parent in the family gets these, whatever their alert settings, so nobody can change money or alerts without the others knowing.";

const NOT_YOU = {
  heading: "Wasn't you?",
  lines: [
    "Someone may be using this login. Change the password (Settings → Account) and check the Balance page.",
    "The admin parent can undo a reward set by hand (Edit → Use the rules) or add an adjustment the other way.",
  ],
};

export type SecurityEvent =
  | { kind: "reward_override"; actorName: string; studentName: string; title: string; before: number | null; after: number | null; when: string }
  | { kind: "adjustment"; actorName: string; studentName: string; amount: number; reason: string; balance: number; when: string }
  | { kind: "alert_address"; actorName: string; before: string | null; after: string | null; when: string }
  | { kind: "admin_change"; actorName: string; targetName: string; admin: boolean; self: boolean; when: string }
  | { kind: "password_reset"; actorName: string; targetName: string; when: string };

/** The email for one event. `fmt` is the family's reward unit ($, minutes, points or their own word). */
export function securityEmail(e: SecurityEvent, fmt: RewardFormat): Email {
  const amount = (n: number | null, signed = false) => formatAmount(n ?? 0, fmt, { signed });
  switch (e.kind) {
    case "reward_override": {
      const what = e.after === null
        ? `put the reward for “${e.title}” (${e.studentName}) back to the normal rules`
        : `set the reward for “${e.title}” (${e.studentName}) by hand`;
      return render(
        `Earn Your A: ${e.actorName} ${e.after === null ? "removed a hand-set reward" : "set a reward by hand"}`,
        `${e.actorName} ${what}: ${amount(e.before, true)} → ${amount(e.after, true)}.`,
        [{ heading: "When", lines: [e.when] }, NOT_YOU],
        FOOTER,
      );
    }
    case "adjustment":
      return render(
        `Earn Your A: ${e.actorName} adjusted ${e.studentName}'s balance by ${amount(e.amount, true)}`,
        `${e.actorName} added an adjustment of ${amount(e.amount, true)} to ${e.studentName}'s balance: “${e.reason}”. The balance is now ${amount(e.balance)}.`,
        [{ heading: "When", lines: [e.when] }, NOT_YOU],
        FOOTER,
      );
    case "alert_address": {
      const change = e.after === null
        ? `removed the alert email address${e.before ? ` (was ${e.before})` : ""}`
        : `changed the alert email address from ${e.before ?? "none"} to ${e.after}`;
      return render(
        `Earn Your A: alert email address changed on ${e.actorName}'s account`,
        `Someone signed in as ${e.actorName} ${change}.`,
        [
          { heading: "When", lines: [e.when] },
          {
            heading: "Wasn't you?",
            lines: [
              "Someone may be using this login to stop alerts from reaching you. Change the password (Settings → Account) and set the address back (Alerts → ⚙️ Settings).",
              "Security emails like this one still go to the login email, which can't be changed in the app.",
            ],
          },
        ],
        FOOTER,
      );
    }
    case "admin_change": {
      const what = e.admin
        ? `made ${e.targetName} an admin. Admins can set rewards by hand, add balance adjustments, add accounts, and reset passwords of parents who aren't admins. Only the owner can make or remove admins.`
        : e.self ? "stopped being an admin." : `took away ${e.targetName}'s admin access.`;
      return render(
        `Earn Your A: ${e.admin ? `${e.targetName} is now an admin` : `${e.self ? e.actorName : e.targetName} is no longer an admin`}`,
        `${e.actorName} ${what}`,
        [{ heading: "When", lines: [e.when] }, { heading: "Wasn't you?", lines: ["Someone may be using an admin's login. Change that password (Settings → My Account), then fix the admins in Settings → Family."] }],
        FOOTER,
      );
    }
    case "password_reset":
      return render(
        `Earn Your A: ${e.actorName} reset ${e.targetName}'s password`,
        `${e.actorName} reset the password for ${e.targetName}'s parent account. ${e.targetName} was signed out everywhere and needs the new temporary password to sign in.`,
        [{ heading: "When", lines: [e.when] }, { heading: "Wasn't you?", lines: ["Someone may be using an admin's login. Ask another admin to reset the password again, and change the admin's password."] }],
        FOOTER,
      );
  }
}

/** "Fri, Dec 11, 7:56 PM" in the family's timezone. */
export function familyTime(date: Date, timeZone: string): string {
  try {
    return date.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone });
  } catch {
    return date.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Denver" });
  }
}

/** Every parent's addresses: login email (if it looks like one) plus alert address, de-duplicated (case-insensitive). */
export function recipientsFrom(
  parents: { id: string; email: string; email_addr: string | null }[],
  extra: { userId: string; address: string | null }[] = [],
): { userId: string; address: string }[] {
  const seen = new Set<string>();
  const out: { userId: string; address: string }[] = [];
  const add = (userId: string, address: string | null | undefined) => {
    const a = address?.trim();
    if (!a || !isEmailAddress(a) || seen.has(a.toLowerCase())) return;
    seen.add(a.toLowerCase());
    out.push({ userId, address: a });
  };
  for (const p of parents) {
    add(p.id, p.email);
    add(p.id, p.email_addr);
  }
  for (const x of extra) add(x.userId, x.address);
  return out;
}

/** Look up the family's details, build the email, and send it to every parent. Never throws. */
export async function sendSecurityAlert(
  db: D1Database,
  apiKey: string | undefined,
  familyId: string,
  build: (when: string) => SecurityEvent,
  extra: { userId: string; address: string | null }[] = [],
): Promise<void> {
  try {
    const { results: parents } = await db
      .prepare(
        `SELECT u.id, u.email, n.email_addr FROM users u LEFT JOIN notification_settings n ON n.user_id = u.id
         WHERE u.family_id = ? AND u.role = 'parent'`,
      )
      .bind(familyId)
      .all<{ id: string; email: string; email_addr: string | null }>();
    const fam = await db
      .prepare(
        `SELECT f.timezone, r.reward_type, r.custom_unit FROM families f LEFT JOIN reward_settings r ON r.family_id = f.id WHERE f.id = ?`,
      )
      .bind(familyId)
      .first<{ timezone: string | null; reward_type: RewardFormat["rewardType"] | null; custom_unit: string | null }>();
    const email = securityEmail(build(familyTime(new Date(), fam?.timezone ?? "America/Denver")), {
      rewardType: fam?.reward_type ?? "money",
      customUnit: fam?.custom_unit ?? "",
    });
    const eventId = crypto.randomUUID();
    for (const r of recipientsFrom(parents, extra)) {
      const ref = `${eventId}:${r.address.toLowerCase()}`;
      await db.prepare("INSERT OR IGNORE INTO email_log (user_id, kind, ref) VALUES (?, 'security', ?)").bind(r.userId, ref).run();
      const result = apiKey
        ? await sendEmail(apiKey, r.address, email, `security-${ref}`)
        : ({ ok: false, retryable: false, error: "RESEND_API_KEY is not set" } as const);
      await db
        .prepare("UPDATE email_log SET status = ?, detail = ? WHERE user_id = ? AND kind = 'security' AND ref = ?")
        .bind(result.ok ? "sent" : "failed", result.ok ? result.id : result.error, r.userId, ref)
        .run();
    }
  } catch (e) {
    console.error("security alert failed", e);
  }
}
