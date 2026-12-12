import type { Env } from "../../_lib/env";
import { generateTempPassword, hashPassword } from "../../_lib/password";
import { getSessionUser } from "../../_lib/session";
import { sendSecurityAlert } from "../../_lib/securityAlerts";

function json(data: unknown, status: number): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

interface ResetBody {
  userId?: string;
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const sessionUser = await getSessionUser(context.env.DB, context.request);
  if (!sessionUser) return json({ error: "Not authenticated" }, 401);
  if (sessionUser.role !== "parent") return json({ error: "Only a parent can reset a password" }, 403);

  let body: ResetBody;
  try {
    body = await context.request.json();
  } catch {
    return json({ error: "Invalid request body" }, 400);
  }

  const userId = body.userId;
  if (!userId) return json({ error: "userId is required" }, 400);

  const target = await context.env.DB
    .prepare("SELECT id, name, email, role, is_admin, is_owner FROM users WHERE id = ? AND family_id = ?")
    .bind(userId, sessionUser.familyId)
    .first<{ id: string; name: string; email: string; role: "parent" | "student"; is_admin: number; is_owner: number }>();
  if (!target) return json({ error: "Not found" }, 404);
  if (target.role === "parent" && !sessionUser.isAdmin) {
    return json({ error: "Only the family admin can reset another parent's password" }, 403);
  }
  // Resetting someone's password locks them out, so an appointed admin can't do it to the owner or another admin
  // (that would be a way to take over). Only the owner can reset an admin; nobody resets the owner's (they use
  // Change password).
  if (target.id !== sessionUser.id && target.is_owner) return json({ error: "Nobody can reset the owner's password" }, 403);
  if (target.id !== sessionUser.id && target.is_admin && !sessionUser.isOwner) {
    return json({ error: "Only the family's owner can reset an admin's password" }, 403);
  }

  const tempPassword = generateTempPassword();
  const hash = await hashPassword(tempPassword);

  await context.env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(hash, target.id).run();
  // Reset invalidates any sessions the account already had, forcing a fresh login with the new password.
  await context.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(target.id).run();

  // Resetting a parent's password locks them out until they get the new one, so every parent hears about it.
  if (target.role === "parent" && target.id !== sessionUser.id) {
    context.waitUntil(
      sendSecurityAlert(context.env.DB, context.env.RESEND_API_KEY, sessionUser.familyId, when => ({
        kind: "password_reset", actorName: sessionUser.name, targetName: target.name, when,
      })),
    );
  }

  return json({ userId: target.id, name: target.name, email: target.email, password: tempPassword }, 200);
};
