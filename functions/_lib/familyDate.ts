import { localClock } from "./emailAlerts";

/** Today's calendar day ("YYYY-MM-DD") in the family's timezone (`families.timezone`, default America/Denver). */
export async function familyToday(db: D1Database, familyId: string, now: Date = new Date()): Promise<string> {
  const row = await db.prepare("SELECT timezone FROM families WHERE id = ?").bind(familyId).first<{ timezone: string | null }>();
  return localClock(now, row?.timezone || "America/Denver").date;
}
