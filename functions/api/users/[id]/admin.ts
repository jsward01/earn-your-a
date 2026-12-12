import type { Env } from "../../../_lib/env";
import { getSessionUser } from "../../../_lib/session";
import { sendSecurityAlert } from "../../../_lib/securityAlerts";

function json(data: unknown, status: number): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

/**
 * Owner-only: make another parent in the family an admin, or take it away (`users.is_admin`). Admins the owner appoints
 * can't appoint or remove admins themselves, and the owner's own admin can't be removed (so a family always has one).
 * Every change emails every parent (security alert), whatever their alert settings.
 */
export const onRequestPut: PagesFunction<Env> = async (context) => {
  const db = context.env.DB;
  const user = await getSessionUser(db, context.request);
  if (!user) return json({ error: "Not authenticated" }, 401);
  if (user.role !== "parent" || !user.isOwner) return json({ error: "Only the family's owner can change who is an admin" }, 403);

  const id = String(context.params.id);
  const target = await db
    .prepare("SELECT id, name, is_admin, is_owner FROM users WHERE id = ? AND family_id = ? AND role = 'parent'")
    .bind(id, user.familyId)
    .first<{ id: string; name: string; is_admin: number; is_owner: number }>();
  if (!target) return json({ error: "Parent not found" }, 404);
  if (target.is_owner) return json({ error: "The owner is always an admin" }, 400);

  let body: { admin?: unknown };
  try {
    body = await context.request.json();
  } catch {
    return json({ error: "Invalid request body" }, 400);
  }
  if (typeof body.admin !== "boolean") return json({ error: "admin must be true or false" }, 400);
  if (body.admin === !!target.is_admin) return json({ isAdmin: body.admin }, 200);

  await db.prepare("UPDATE users SET is_admin = ? WHERE id = ?").bind(body.admin ? 1 : 0, id).run();

  context.waitUntil(
    sendSecurityAlert(db, context.env.RESEND_API_KEY, user.familyId, when => ({
      kind: "admin_change", actorName: user.name, targetName: target.name, admin: body.admin as boolean, self: false, when,
    })),
  );
  return json({ isAdmin: body.admin }, 200);
};
