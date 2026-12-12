import type { Env } from "../../_lib/env";
import { generateTempPassword, hashPassword } from "../../_lib/password";
import { getSessionUser } from "../../_lib/session";

function json(data: unknown, status: number): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

interface UserRow {
  id: string;
  name: string;
  role: "parent" | "student";
  email: string;
  is_admin: number;
  is_owner: number;
  avatar: string | null;
  rewards_start_date: string | null;
  email_alerts_allowed: number;
  messaging_allowed: number;
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const user = await getSessionUser(context.env.DB, context.request);
  if (!user) return json({ error: "Not authenticated" }, 401);
  if (user.role !== "parent") return json({ error: "Only a parent can view account access" }, 403);

  const { results } = await context.env.DB
    .prepare("SELECT id, name, role, email, is_admin, is_owner, avatar, rewards_start_date, email_alerts_allowed, messaging_allowed FROM users WHERE family_id = ? ORDER BY role DESC, created_at, id")
    .bind(user.familyId)
    .all<UserRow>();

  return json(
    results.map(r => ({ id: r.id, name: r.name, role: r.role, email: r.email, isAdmin: !!r.is_admin || !!r.is_owner, isOwner: !!r.is_owner, avatar: r.avatar, rewardsStartDate: r.rewards_start_date, emailAlertsAllowed: r.email_alerts_allowed === 1, messagingAllowed: r.messaging_allowed === 1 })),
    200,
  );
};

interface AddAccountBody {
  name?: string;
  email?: string;
  role?: "parent" | "student";
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const user = await getSessionUser(context.env.DB, context.request);
  if (!user) return json({ error: "Not authenticated" }, 401);
  if (user.role !== "parent" || !user.isAdmin) {
    return json({ error: "Only the family admin can add accounts" }, 403);
  }

  let body: AddAccountBody;
  try {
    body = await context.request.json();
  } catch {
    return json({ error: "Invalid request body" }, 400);
  }

  const role = body.role ?? "parent";
  if (role !== "parent" && role !== "student") return json({ error: "role must be 'parent' or 'student'" }, 400);

  const name = body.name?.trim();
  const email = body.email?.trim().toLowerCase();
  if (!name || !email) return json({ error: "Name and email are required" }, 400);

  const existing = await context.env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
  if (existing) return json({ error: "That email is already in use" }, 409);

  const id = crypto.randomUUID();
  const tempPassword = generateTempPassword();
  const passwordHash = await hashPassword(tempPassword);

  await context.env.DB.prepare(
    "INSERT INTO users (id, family_id, role, name, email, password_hash, is_admin) VALUES (?, ?, ?, ?, ?, ?, 0)",
  )
    .bind(id, user.familyId, role, name, email, passwordHash)
    .run();

  return json({ userId: id, name, email, role, password: tempPassword }, 200);
};
