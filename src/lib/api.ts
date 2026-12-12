import type { ExtractedItem } from "./import/types";
import type { AuthUser, Assignment, AssignmentPlanForm, EmailAlertSettings, FamilyMessage, MessageThread, RewardSettings, SavedPlan, SavingsGoal } from "../types";
import { fromApiRow, type AssignmentApiRow } from "./assignments";

async function parseJsonOrThrow(res: Response): Promise<unknown> {
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const message = data && typeof data === "object" && "error" in data ? String((data as { error: unknown }).error) : "Request failed";
    throw new Error(message);
  }
  return data;
}

/**
 * Which student a parent is currently looking at. Appended as `?studentId=` to
 * every student-scoped request; the server validates it against the parent's
 * family. Students never set this (the server scopes them to themselves).
 */
let activeStudentId: string | null = null;

export function setActiveStudent(id: string | null): void {
  activeStudentId = id;
}

function scoped(url: string): string {
  return activeStudentId ? `${url}?studentId=${encodeURIComponent(activeStudentId)}` : url;
}

export async function fetchCurrentUser(): Promise<AuthUser | null> {
  const res = await fetch("/api/auth/me");
  if (res.status === 401) return null;
  return (await parseJsonOrThrow(res)) as AuthUser;
}

export async function login(email: string, password: string): Promise<AuthUser> {
  const res = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  return (await parseJsonOrThrow(res)) as AuthUser;
}

export async function logout(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST" });
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  const res = await fetch("/api/auth/change-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ currentPassword, newPassword }),
  });
  await parseJsonOrThrow(res);
}

export interface AssignmentInput {
  title: string;
  subject: string;
  type: Assignment["type"];
  dueDate: string;
  /** Parents only — the server refuses these from a student. */
  status?: Assignment["status"];
  grade?: number | null;
  /** Parents only: the school marked it Late (forfeits the reward when "Missing or late work forfeits" is on). */
  late?: boolean;
  /** Parents only: set or clear (null) the reward hold by hand. Leave it out to let the rules decide. */
  rewardHold?: Assignment["rewardHold"];
  /** Parents only, existing work: a hand-set reward (any amount); null = back to the rules. */
  rewardOverride?: number | null;
}

export async function fetchAssignments(): Promise<Assignment[]> {
  const res = await fetch(scoped("/api/assignments"));
  const data = (await parseJsonOrThrow(res)) as AssignmentApiRow[];
  return data.map(fromApiRow);
}

export async function createAssignment(input: AssignmentInput): Promise<Assignment> {
  const res = await fetch(scoped("/api/assignments"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = (await parseJsonOrThrow(res)) as AssignmentApiRow;
  return fromApiRow(data);
}

export async function updateAssignment(id: string, input: Partial<AssignmentInput>): Promise<Assignment> {
  const res = await fetch(`/api/assignments/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = (await parseJsonOrThrow(res)) as AssignmentApiRow;
  return fromApiRow(data);
}

export interface AssignmentImpact {
  changed: boolean;
  summary: string;
  /** The reward hold the item would have after saving. */
  rewardHold?: Assignment["rewardHold"];
  rewardOverride?: number | null;
  ledgerBefore: number | null;
  ledgerAfter: number | null;
  delta: number;
  balanceBefore: number;
  balanceAfter: number;
}

/** What saving these edits would do to the ledger and balance. Writes nothing. */
export async function previewAssignmentUpdate(id: string, input: Partial<AssignmentInput>): Promise<AssignmentImpact> {
  const res = await fetch(`/api/assignments/${id}?dryRun=1`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await parseJsonOrThrow(res)) as AssignmentImpact;
}

export interface HistoryEntry {
  id: string;
  assignmentId: string;
  action: "create" | "update" | "delete";
  summary: string;
  ledgerBefore: number | null;
  ledgerAfter: number | null;
  createdAt: string;
  actorName: string;
  actorRole: "parent" | "student";
}

/** Parent-only. One assignment's changes, or (no id) the selected student's most recent changes. */
export async function fetchAssignmentHistory(assignmentId?: string, limit = 30): Promise<HistoryEntry[]> {
  const base = scoped("/api/assignment-history");
  const q = new URLSearchParams({ limit: String(limit) });
  if (assignmentId) q.set("assignmentId", assignmentId);
  const res = await fetch(`${base}${base.includes("?") ? "&" : "?"}${q}`);
  return (await parseJsonOrThrow(res)) as HistoryEntry[];
}

export async function deleteAssignment(id: string): Promise<void> {
  const res = await fetch(`/api/assignments/${id}`, { method: "DELETE" });
  if (res.status !== 204 && !res.ok) {
    await parseJsonOrThrow(res);
  }
}

export interface RewardSummary {
  studentId: string;
  studentName: string;
  studentAvatar: string | null;
  balance: number;
  /** The amount held back right now (for a percentage holdback, that percentage of the balance). */
  holdback: number;
  holdbackType?: "amount" | "percent";
  holdbackSetting?: number;
  available: number;
  rewardType: string;
  payoutPending: boolean;
  pendingPayoutId: string | null;
  /** When rewards started for this student; null = never set (the first grade import asks). */
  rewardsStartDate?: string | null;
}

export async function fetchRewardSummary(): Promise<RewardSummary> {
  const res = await fetch(scoped("/api/rewards/summary"));
  return (await parseJsonOrThrow(res)) as RewardSummary;
}

export interface RewardTransaction {
  id: string;
  amount: number;
  reason: string;
  subject: string | null;
  type: string | null;
  createdAt: string;
}

export async function fetchRewardTransactions(): Promise<RewardTransaction[]> {
  const res = await fetch(scoped("/api/rewards/transactions"));
  return (await parseJsonOrThrow(res)) as RewardTransaction[];
}

export interface PayoutRequestRow {
  id: string;
  amount: number;
  holdbackAmount: number;
  status: "pending" | "paid" | "denied" | "delayed";
  requestedAt: string;
  resolvedAt: string | null;
}

/** Your own accent color; null goes back to your role's default. */
export async function saveAccent(accent: string | null): Promise<void> {
  const res = await fetch("/api/account/accent", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accent }),
  });
  await parseJsonOrThrow(res);
}

/** A student's own choice of which cards show at the bottom of their Home page; a field left out keeps its value. */
export async function saveHomeCards(cards: { classAverages?: boolean; progress?: boolean }): Promise<{ showClassAverages: boolean; showProgress: boolean }> {
  const res = await fetch("/api/account/home-cards", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(cards),
  });
  return (await parseJsonOrThrow(res)) as { showClassAverages: boolean; showProgress: boolean };
}

/** The signed-in person's read and dismissed alerts (Alerts page). */
export async function fetchNotificationState(): Promise<{ read: string[]; dismissed: string[] }> {
  return (await parseJsonOrThrow(await fetch("/api/notification-state"))) as { read: string[]; dismissed: string[] };
}

export async function saveNotificationState(ids: string[], state: "read" | "dismissed"): Promise<void> {
  const res = await fetch("/api/notification-state", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids, state }),
  });
  await parseJsonOrThrow(res);
}

export async function fetchPayouts(): Promise<PayoutRequestRow[]> {
  const res = await fetch(scoped("/api/payouts"));
  return (await parseJsonOrThrow(res)) as PayoutRequestRow[];
}

export async function requestPayout(): Promise<PayoutRequestRow> {
  const res = await fetch("/api/payouts", { method: "POST" });
  return (await parseJsonOrThrow(res)) as PayoutRequestRow;
}

/** Parent-only: pay out now (any time, whatever the payout schedule). Paid at once; default amount = what's available. */
export async function parentPayout(amount: number): Promise<PayoutRequestRow> {
  const res = await fetch(scoped("/api/payouts"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ amount }),
  });
  return (await parseJsonOrThrow(res)) as PayoutRequestRow;
}

export async function resolvePayout(id: string, action: "approve" | "deny"): Promise<PayoutRequestRow> {
  const res = await fetch(`/api/payouts/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action }),
  });
  return (await parseJsonOrThrow(res)) as PayoutRequestRow;
}

export async function fetchSavingsGoal(): Promise<SavingsGoal | null> {
  const res = await fetch(scoped("/api/savings-goal"));
  return (await parseJsonOrThrow(res)) as SavingsGoal | null;
}

export async function saveSavingsGoal(goal: SavingsGoal): Promise<SavingsGoal> {
  const res = await fetch(scoped("/api/savings-goal"), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(goal),
  });
  return (await parseJsonOrThrow(res)) as SavingsGoal;
}

// Not scoped by student: each signed-in user (parent or student) has their own.
export async function fetchEmailAlertSettings(): Promise<EmailAlertSettings> {
  const res = await fetch("/api/notification-settings");
  return (await parseJsonOrThrow(res)) as EmailAlertSettings;
}

export async function saveEmailAlertSettings(settings: EmailAlertSettings): Promise<EmailAlertSettings> {
  const res = await fetch("/api/notification-settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
  return (await parseJsonOrThrow(res)) as EmailAlertSettings;
}

/** Email a test to the signed-in user's saved alert address. Returns the address it went to. */
export async function sendTestEmail(): Promise<string> {
  const res = await fetch("/api/test-email", { method: "POST" });
  return ((await parseJsonOrThrow(res)) as { sentTo: string }).sentTo;
}

export async function fetchRewardSettings(): Promise<RewardSettings> {
  const res = await fetch("/api/reward-settings");
  return (await parseJsonOrThrow(res)) as RewardSettings;
}

export async function saveRewardSettings(settings: RewardSettings): Promise<RewardSettings> {
  const res = await fetch("/api/reward-settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
  return (await parseJsonOrThrow(res)) as RewardSettings;
}

export interface RepriceStudent {
  studentId: string;
  name: string;
  unpaid: { count: number; delta: number };
  paid: { count: number; delta: number };
  delta: number;
  groups: { type: "assignment" | "quiz" | "test"; before: number; after: number; count: number; delta: number }[];
  balanceBefore: number;
  balanceAfter: number;
}

/** Only students whose graded work would change; empty = that work is already at today's rates. */
export interface RepricePreview {
  students: RepriceStudent[];
}

/** Parent-only: what recalculating graded work due on or after `from` at today's rates would do. Writes nothing. */
export async function fetchRepricePreview(from: string): Promise<RepricePreview> {
  const res = await fetch(`/api/rewards/reprice?from=${encodeURIComponent(from)}`);
  return (await parseJsonOrThrow(res)) as RepricePreview;
}

/** Parent-only: recalculate graded work due on or after `from` at today's rates (every student in the family). */
export async function applyReprice(from: string): Promise<RepricePreview> {
  const res = await fetch("/api/rewards/reprice", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ from }),
  });
  return (await parseJsonOrThrow(res)) as RepricePreview;
}

export interface FamilyAccount {
  id: string;
  name: string;
  role: "parent" | "student";
  email: string;
  isAdmin: boolean;
  isOwner?: boolean;
  avatar: string | null;
  /** Students only: when rewards started (null = not set yet). */
  rewardsStartDate?: string | null;
  /** Students only: false = a parent turned off alert emails to this student. */
  emailAlertsAllowed?: boolean;
  /** Students only: false = a parent turned off messaging for this student. */
  messagingAllowed?: boolean;
}

export async function fetchFamilyAccounts(): Promise<FamilyAccount[]> {
  const res = await fetch("/api/users");
  return (await parseJsonOrThrow(res)) as FamilyAccount[];
}

export interface PasswordResetResult {
  userId: string;
  name: string;
  email: string;
  role?: "parent" | "student";
  password: string;
}

export async function resetUserPassword(userId: string): Promise<PasswordResetResult> {
  const res = await fetch("/api/auth/reset-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId }),
  });
  return (await parseJsonOrThrow(res)) as PasswordResetResult;
}

export async function addAccount(role: "parent" | "student", name: string, email: string): Promise<PasswordResetResult> {
  const res = await fetch("/api/users", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ role, name, email }),
  });
  return (await parseJsonOrThrow(res)) as PasswordResetResult;
}

/** Makes a plan with the AI and saves it to the student's account. */
export async function generateAssignmentPlan(form: AssignmentPlanForm): Promise<SavedPlan> {
  const res = await fetch("/api/ai/assignment-plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(form),
  });
  return (await parseJsonOrThrow(res)) as SavedPlan;
}

export async function fetchPlans(): Promise<SavedPlan[]> {
  return (await parseJsonOrThrow(await fetch("/api/ai/plans"))) as SavedPlan[];
}

export async function setPlanChecked(id: string, checked: number[]): Promise<SavedPlan> {
  const res = await fetch(`/api/ai/plans/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ checked }),
  });
  return (await parseJsonOrThrow(res)) as SavedPlan;
}

export async function deletePlan(id: string): Promise<void> {
  await parseJsonOrThrow(await fetch(`/api/ai/plans/${encodeURIComponent(id)}`, { method: "DELETE" }));
}

export async function setStudentAvatar(userId: string, avatar: string | null): Promise<void> {
  const res = await fetch(`/api/users/${encodeURIComponent(userId)}/avatar`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ avatar }),
  });
  await parseJsonOrThrow(res);
}

export interface Adjustment {
  id: string;
  /** Signed: + added to the balance, − taken away. */
  amount: number;
  reason: string;
  /** The payout that settled (and locked) it; null while it's still in the current period. */
  payoutId: string | null;
  createdAt: string;
  createdByName: string | null;
}

export async function fetchAdjustments(): Promise<Adjustment[]> {
  const res = await fetch(scoped("/api/adjustments"));
  return (await parseJsonOrThrow(res)) as Adjustment[];
}

export async function createAdjustment(amount: number, reason: string): Promise<{ adjustment: Adjustment; balance: number }> {
  const res = await fetch(scoped("/api/adjustments"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ amount, reason }),
  });
  return (await parseJsonOrThrow(res)) as { adjustment: Adjustment; balance: number };
}

export interface ImportIgnore {
  id: string;
  classKey: string;
  titleKey: string;
  className: string;
  title: string;
  createdAt: string;
  createdByName: string | null;
}

export async function fetchImportIgnores(): Promise<ImportIgnore[]> {
  const res = await fetch(scoped("/api/import-ignores"));
  return (await parseJsonOrThrow(res)) as ImportIgnore[];
}

export async function ignoreImportItem(className: string, title: string): Promise<ImportIgnore> {
  const res = await fetch(scoped("/api/import-ignores"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ className, title }),
  });
  return (await parseJsonOrThrow(res)) as ImportIgnore;
}

export async function unignoreImportItem(id: string): Promise<void> {
  const res = await fetch(`/api/import-ignores/${id}`, { method: "DELETE" });
  await parseJsonOrThrow(res);
}

/** Parent-only: have Claude read pasted text and/or screenshots from any school system into assignments (nothing is saved). */
export async function extractGrades(input: { text?: string; images?: { mediaType: string; data: string }[] }): Promise<ExtractedItem[]> {
  const res = await fetch("/api/import/extract", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...input, today: new Date().toLocaleDateString("en-CA") }),
  });
  return ((await parseJsonOrThrow(res)) as { items: ExtractedItem[] }).items;
}

/** Parent-only: allow or stop alert emails to a student. */
export async function setStudentEmailAlerts(studentId: string, allowed: boolean): Promise<boolean> {
  const res = await fetch(`/api/users/${studentId}/email-alerts`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ allowed }),
  });
  return ((await parseJsonOrThrow(res)) as { emailAlertsAllowed: boolean }).emailAlertsAllowed;
}

/** Admin-only: make another parent an admin, or take it away (409 if it would leave the family with no admin). */
export async function setParentAdmin(userId: string, admin: boolean): Promise<boolean> {
  const res = await fetch(`/api/users/${userId}/admin`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ admin }),
  });
  return ((await parseJsonOrThrow(res)) as { isAdmin: boolean }).isAdmin;
}

/** Parent-only: turn messaging on or off for a student. */
export async function setStudentMessaging(studentId: string, allowed: boolean): Promise<boolean> {
  const res = await fetch(`/api/users/${studentId}/messaging`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ allowed }),
  });
  return ((await parseJsonOrThrow(res)) as { messagingAllowed: boolean }).messagingAllowed;
}

/** The family chat with the current student. Loading it marks it read. */
export async function fetchMessages(): Promise<MessageThread> {
  return (await parseJsonOrThrow(await fetch(scoped("/api/messages")))) as MessageThread;
}

export async function sendMessage(body: string): Promise<FamilyMessage> {
  const res = await fetch(scoped("/api/messages"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ body }),
  });
  return (await parseJsonOrThrow(res)) as FamilyMessage;
}

/** For the Messages tab badge. `allowed: false` means the student's messaging is off. */
export async function fetchUnreadMessages(): Promise<{ allowed: boolean; count: number }> {
  return (await parseJsonOrThrow(await fetch(scoped("/api/messages/unread")))) as { allowed: boolean; count: number };
}

/** Parent-only: set when rewards start for a student (YYYY-MM-DD, today or earlier). */
export async function setRewardsStart(studentId: string, date: string): Promise<string> {
  const res = await fetch(`/api/users/${studentId}/rewards-start`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ date }),
  });
  return ((await parseJsonOrThrow(res)) as { rewardsStartDate: string }).rewardsStartDate;
}

/** Parent-only: delete several assignments at once. Paid-out work is skipped (it's archived), not deleted. */
export async function deleteAssignments(ids: string[]): Promise<{ deleted: string[]; skipped: { id: string; reason: "not_found" | "paid_out" }[]; balance: number | null }> {
  const res = await fetch("/api/assignments/bulk-delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
  });
  return (await parseJsonOrThrow(res)) as { deleted: string[]; skipped: { id: string; reason: "not_found" | "paid_out" }[]; balance: number | null };
}

export type ClassMode = "pays" | "track" | "leave_out";

/** A class set to Track only or Leave out (every class not listed pays). */
export interface ClassSetting {
  id: string;
  classKey: string;
  className: string;
  mode: Exclude<ClassMode, "pays">;
  createdAt: string;
  createdByName: string | null;
}

export interface ClassSettings {
  classes: ClassSetting[];
  /** Show Track only work in the Overview's to-do lists. */
  showTrackOnlyAlerts: boolean;
}

/** What applying a class setting to the work already in the app does (unpaid work only). */
export interface ClassChangeEffect {
  count: number;
  delta: number;
  balanceBefore: number;
  balanceAfter: number;
}

export async function fetchClassSettings(): Promise<ClassSettings> {
  const res = await fetch(scoped("/api/class-settings"));
  return (await parseJsonOrThrow(res)) as ClassSettings;
}

/** Set a class to Pays / Track only / Leave out; `dryRun` returns the effect on existing work without saving. */
export async function setClassMode(
  body: { className: string; mode: ClassMode; applyToExisting: boolean },
  dryRun = false,
): Promise<{ classes?: ClassSetting[]; affected: ClassChangeEffect }> {
  const url = scoped("/api/class-settings");
  const res = await fetch(dryRun ? `${url}${url.includes("?") ? "&" : "?"}dryRun=1` : url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await parseJsonOrThrow(res)) as { classes?: ClassSetting[]; affected: ClassChangeEffect };
}

export async function setTrackOnlyAlerts(show: boolean): Promise<boolean> {
  const res = await fetch(scoped("/api/class-settings/alerts"), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ show }),
  });
  return ((await parseJsonOrThrow(res)) as { showTrackOnlyAlerts: boolean }).showTrackOnlyAlerts;
}
