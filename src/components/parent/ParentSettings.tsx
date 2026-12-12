import { useEffect, useState } from "react";
import type { AuthUser, RewardSettings } from "../../types";
import { addAccount, fetchFamilyAccounts, fetchRewardSettings, resetUserPassword, saveRewardSettings, setRewardsStart, setParentAdmin, setStudentEmailAlerts, setStudentMessaging, type FamilyAccount, type PasswordResetResult } from "../../lib/api";
import { formatDay } from "../../lib/dates";
import { ChangePasswordCard } from "../shared/ChangePasswordCard";
import { AppearanceCard } from "../shared/AppearanceCard";
import { AccentCard } from "../shared/AccentCard";
import { Avatar } from "../shared/Avatar";
import { DEFAULT_REWARD_SETTINGS, unitWord } from "../../lib/rewards";
import { RepriceModal } from "./RepriceModal";

interface ParentSettingsProps {
  user: AuthUser;
  /** After the parent picks their own app color (My Account). */
  onAccentSaved: (accent: string | null) => void;
  /** Called after the student list or a student's details change (added, new picture). */
  onStudentsChanged: () => void;
  /** Called with the saved settings so every screen switches to the new amounts immediately. */
  onSettingsSaved: (settings: RewardSettings) => void;
  /** Called after past grades were recalculated, so the balance and the work's amounts reload everywhere. */
  onRewardsRecalculated: () => void;
}

type AmountKey = "assignmentReward" | "quizReward" | "testReward" | "assignmentPenalty" | "quizPenalty" | "testPenalty";

/** The three kinds of work, each with its own reward and its own penalty. */
const REWARD_FIELDS: { label: string; key: AmountKey }[] = [
  { label: "Regular assignment", key: "assignmentReward" },
  { label: "Quiz", key: "quizReward" },
  { label: "Test / exam", key: "testReward" },
];
const PENALTY_FIELDS: { label: string; key: AmountKey }[] = [
  { label: "Regular assignment", key: "assignmentPenalty" },
  { label: "Quiz", key: "quizPenalty" },
  { label: "Test / exam", key: "testPenalty" },
];

/** Saving a change to any reward or penalty amount asks when the new amounts should start. */
const amountsChanged = (a: RewardSettings, b: RewardSettings) => [...REWARD_FIELDS, ...PENALTY_FIELDS].some(f => a[f.key] !== b[f.key]);

type SettingsTab = "rewards" | "payouts" | "family" | "account";
const TABS: { val: SettingsTab; icon: string; label: string }[] = [
  { val: "rewards", icon: "🏆", label: "Rewards" },
  { val: "payouts", icon: "💸", label: "Payouts" },
  { val: "family", icon: "👨‍👩‍👧", label: "Family" },
  { val: "account", icon: "👤", label: "My Account" },
];

/** One labeled number box: "Quiz  $ [10] each". */
/** An on/off switch row, like the bonus switches below. */
function SwitchRow({ label, hint, on, onChange }: { label: string; hint: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0"><p className="text-sm text-gray-700">{label}</p><p className="text-xs text-gray-400">{hint}</p></div>
      <button role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
        className={`w-12 h-6 rounded-full transition-all relative shrink-0 ${on ? "bg-indigo-600" : "bg-gray-200"}`}>
        <div className={`w-5 h-5 bg-white rounded-full absolute top-0.5 transition-all shadow ${on ? "left-6" : "left-0.5"}`} />
      </button>
    </div>
  );
}

function NumberRow({ label, hint, value, onChange, prefix, suffix, max, children }: {
  label: string; hint?: string; value: number; onChange: (n: number) => void; prefix?: string; suffix?: string; max?: number; children?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm text-gray-700">{label}</p>
        {hint && <p className="text-xs text-gray-400">{hint}</p>}
      </div>
      <div className="flex items-center gap-1 shrink-0">
        {children}
        {prefix && <span className="text-gray-500 text-sm">{prefix}</span>}
        <input type="number" min={0} max={max} value={value} onChange={e => onChange(parseFloat(e.target.value))}
          className="w-16 border border-gray-200 rounded-lg px-2 py-1 text-sm text-center focus:outline-none focus:ring-2 focus:ring-indigo-300" />
        {suffix && <span className="text-gray-400 text-xs">{suffix}</span>}
      </div>
    </div>
  );
}

/** What to show around a reward amount's number box for the selected type. */
function rewardAffixes(s: Pick<RewardSettings, "rewardType" | "customUnit">, suffix: string): { prefix: string; suffix: string } {
  return s.rewardType === "money" ? { prefix: "$", suffix } : { prefix: "", suffix: `${unitWord(s)} ${suffix}` };
}

const BONUS_FIELDS: { key: "excellenceBonus" | "streakBonus"; label: string; desc: string }[] = [
  { key: "excellenceBonus", label: "Excellence Bonus", desc: "Extra reward for 80%+ and 90%+ grades" },
  { key: "streakBonus", label: "Weekly Streak Bonus", desc: "Bonus for completing all assignments in a week" },
];

const REWARD_TYPES: { val: RewardSettings["rewardType"]; icon: string; label: string }[] = [
  { val: "money", icon: "💰", label: "Money" },
  { val: "screen", icon: "🎮", label: "Screen Time" },
  { val: "points", icon: "⭐", label: "Points" },
  { val: "custom", icon: "🎁", label: "Custom" },
];

const PAYOUT_SCHEDULES: { val: RewardSettings["payoutSchedule"]; label: string }[] = [
  { val: "request", label: "Student Request + Approval" },
  { val: "monthly", label: "Monthly Automatic" },
  { val: "manual", label: "Parent Initiated Only" },
];

export function ParentSettings({ user, onAccentSaved, onStudentsChanged, onSettingsSaved, onRewardsRecalculated }: ParentSettingsProps) {
  const [tab, setTab] = useState<SettingsTab>("rewards");
  const [settings, setSettings] = useState<RewardSettings>(DEFAULT_REWARD_SETTINGS);
  // What the server has, to tell whether a save changed any amounts.
  const [savedSettings, setSavedSettings] = useState<RewardSettings>(DEFAULT_REWARD_SETTINGS);
  const [askReprice, setAskReprice] = useState(false);
  const [repriceNote, setRepriceNote] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<FamilyAccount[]>([]);
  const [resettingId, setResettingId] = useState<string | null>(null);
  const [editingStart, setEditingStart] = useState<string | null>(null);
  const [startDraft, setStartDraft] = useState("");
  const [savingStart, setSavingStart] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const [alertsSaving, setAlertsSaving] = useState<string | null>(null);
  const [alertsError, setAlertsError] = useState<{ id: string; message: string } | null>(null);
  const [messagingSaving, setMessagingSaving] = useState<string | null>(null);
  const [messagingError, setMessagingError] = useState<{ id: string; message: string } | null>(null);

  async function handleToggleMessaging(studentId: string, allowed: boolean) {
    setMessagingSaving(studentId);
    setMessagingError(null);
    try {
      await setStudentMessaging(studentId, allowed);
      loadAccounts();
    } catch (err) {
      setMessagingError({ id: studentId, message: err instanceof Error ? err.message : "Couldn't save" });
    } finally {
      setMessagingSaving(null);
    }
  }

  async function handleToggleEmailAlerts(studentId: string, allowed: boolean) {
    setAlertsSaving(studentId);
    setAlertsError(null);
    try {
      await setStudentEmailAlerts(studentId, allowed);
      loadAccounts();
    } catch (err) {
      setAlertsError({ id: studentId, message: err instanceof Error ? err.message : "Couldn't save" });
    } finally {
      setAlertsSaving(null);
    }
  }

  async function handleSaveStart(studentId: string) {
    setSavingStart(true);
    setStartError(null);
    try {
      await setRewardsStart(studentId, startDraft);
      setEditingStart(null);
      loadAccounts();
      onStudentsChanged(); // the header summary carries the date too
    } catch (err) {
      setStartError(err instanceof Error ? err.message : "Couldn't save the date");
    } finally {
      setSavingStart(false);
    }
  }
  const [resetResult, setResetResult] = useState<PasswordResetResult | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [addRole, setAddRole] = useState<"parent" | "student" | null>(null);
  const [addName, setAddName] = useState("");
  const [addEmail, setAddEmail] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [addResult, setAddResult] = useState<PasswordResetResult | null>(null);

  function update<K extends keyof RewardSettings>(key: K, val: RewardSettings[K]) {
    setSettings({ ...settings, [key]: val });
    setSaved(false);
  }

  /** Flip the holdback between a fixed amount and a percentage of the balance (a percentage can't exceed 100). */
  function switchHoldbackType(t: RewardSettings["holdbackType"]) {
    setSettings({ ...settings, holdbackType: t, holdback: t === "percent" && settings.holdback > 100 ? 20 : settings.holdback });
    setSaved(false);
  }

  const [adminSaving, setAdminSaving] = useState<string | null>(null);
  const [adminError, setAdminError] = useState<{ id: string; message: string } | null>(null);
  const [confirmAdmin, setConfirmAdmin] = useState<{ id: string; name: string; admin: boolean } | null>(null);

  async function handleSetAdmin(id: string, admin: boolean) {
    setAdminSaving(id);
    setAdminError(null);
    try {
      await setParentAdmin(id, admin);
      setConfirmAdmin(null);
      loadAccounts();
    } catch (err) {
      setAdminError({ id, message: err instanceof Error ? err.message : "Couldn't save" });
      setConfirmAdmin(null);
    } finally {
      setAdminSaving(null);
    }
  }

  function loadAccounts() {
    fetchFamilyAccounts().then(setAccounts).catch(err => console.error("Failed to load accounts", err));
  }

  useEffect(() => {
    loadAccounts();
    fetchRewardSettings().then(s => { setSettings(s); setSavedSettings(s); }).catch(err => console.error("Failed to load reward settings", err));
  }, []);

  async function handleAddAccount() {
    if (!addRole) return;
    setAdding(true);
    setAddError(null);
    try {
      const result = await addAccount(addRole, addName.trim(), addEmail.trim());
      setAddResult(result);
      setAddName("");
      setAddEmail("");
      setAddRole(null);
      loadAccounts();
      if (addRole === "student") onStudentsChanged();
    } catch (e) {
      setAddError(e instanceof Error ? e.message : `Failed to add ${addRole} account`);
    } finally {
      setAdding(false);
    }
  }

  async function handleSave() {
    setSaving(true);
    setSaveError(null);
    try {
      const result = await saveRewardSettings(settings);
      setSettings(result);
      setSavedSettings(result);
      onSettingsSaved(result);
      setSaved(true);
      setRepriceNote(null);
      if (amountsChanged(savedSettings, result)) setAskReprice(true);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  }

  async function handleReset(userId: string) {
    setResettingId(userId);
    setResetError(null);
    try {
      const result = await resetUserPassword(userId);
      setResetResult(result);
    } catch (e) {
      setResetError(e instanceof Error ? e.message : "Failed to reset password");
    } finally {
      setResettingId(null);
    }
  }

  const byName = (a: FamilyAccount, b: FamilyAccount) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  // Admin is always first among parents; everyone else (and all students) alphabetical.
  const parents = accounts.filter(a => a.role === "parent").sort((a, b) => Number(b.isAdmin) - Number(a.isAdmin) || byName(a, b));
  const students = accounts.filter(a => a.role === "student").sort(byName);

  const unit = settings.rewardType === "money" ? "$" : unitWord(settings, 2);
  const showSave = tab === "rewards" || tab === "payouts";

  return (
    <div className="pb-4 px-4 pt-4 space-y-4">
      <div className="grid grid-cols-4 gap-1.5" role="tablist" aria-label="Settings categories">
        {TABS.map(t => (
          <button key={t.val} role="tab" aria-selected={tab === t.val} onClick={() => setTab(t.val)}
            className={`min-h-14 rounded-xl text-xs font-semibold flex flex-col items-center justify-center gap-0.5 border ${tab === t.val ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-gray-600 border-gray-200"}`}>
            <span className="text-lg leading-none">{t.icon}</span>{t.label}
          </button>
        ))}
      </div>

      {tab === "rewards" && <>
      <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 space-y-4">
        <p className="text-xs text-gray-400 font-medium">REWARD TYPE</p>
        <div className="grid grid-cols-2 gap-2">
          {REWARD_TYPES.map(r => (
            <button key={r.val} onClick={() => update("rewardType", r.val)}
              className={`py-3 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 transition-all ${settings.rewardType === r.val ? "bg-indigo-600 text-white" : "bg-gray-100 text-gray-600"}`}>
              <span>{r.icon}</span>{r.label}
            </button>
          ))}
        </div>
        {settings.rewardType === "custom" && (
          <label className="block">
            <span className="block text-xs font-medium text-gray-500 mb-1">What do you call the reward?</span>
            <input
              value={settings.customUnit} maxLength={20} placeholder="e.g. stars, tokens, minutes of gaming"
              onChange={e => update("customUnit", e.target.value)}
              className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
            />
          </label>
        )}
        <p className="text-xs text-gray-400">
          Changing the type only changes the unit shown. Numbers aren't converted (20 stays 20), so review the amounts below. It's best to choose this before grades start adding up.
        </p>
      </div>


        <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 space-y-4">
          <div>
            <p className="text-xs text-gray-400 font-medium">REWARDS</p>
            <p className="text-xs text-gray-400 mt-1">Earned when the work is graded at or above the passing grade.</p>
          </div>
          {REWARD_FIELDS.map(f => {
            const { prefix, suffix } = rewardAffixes(settings, "each");
            return <NumberRow key={f.key} label={f.label} value={settings[f.key]} onChange={n => update(f.key, n)} prefix={prefix} suffix={suffix} />;
          })}
        </div>

        <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 space-y-4">
          <p className="text-xs text-gray-400 font-medium">PASSING GRADE &amp; RETAKES</p>
          <NumberRow label="Passing grade" hint="At or above this earns the reward." value={settings.passingThreshold} onChange={n => update("passingThreshold", n)} suffix="%" max={100} />
          <SwitchRow label="Allow retakes" hint="Missing or failed work can be turned in or retaken for the reward."
            on={settings.makeupWindow > 0} onChange={on => update("makeupWindow", on ? DEFAULT_REWARD_SETTINGS.makeupWindow : 0)} />
          {settings.makeupWindow > 0
            ? <>
                <NumberRow label="Retake window" hint="Time to retake missing or failed work." value={settings.makeupWindow} onChange={n => update("makeupWindow", n)} suffix="days" />
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm font-medium text-gray-700">Window starts</p>
                    <div className="flex shrink-0 rounded-lg overflow-hidden border border-gray-200" role="group" aria-label="Retake window starts">
                      {([[true, "Due date"], [false, "When graded"]] as const).map(([fromDue, label]) => (
                        <button key={label} type="button" onClick={() => update("windowFromDue", fromDue)} aria-pressed={settings.windowFromDue === fromDue}
                          className={`px-3 py-1 text-xs font-semibold ${settings.windowFromDue === fromDue ? "bg-indigo-600 text-white" : "bg-gray-100 text-gray-600"}`}>
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="text-xs text-gray-400 mt-1">{settings.windowFromDue
                    ? `The ${settings.makeupWindow} days count from the due date, even if the grade is entered later. A grade entered after that has no retake.`
                    : `The ${settings.makeupWindow} days start when the grade (or missing) is entered in the app.`}</p>
                </div>
                <p className="text-xs text-gray-400 font-medium pt-1">RETAKES FOR LOW GRADES</p>
                <SwitchRow label="Assignments" hint={settings.retakeAssignments ? "A low assignment grade can be redone in the window." : "Off: a low assignment grade is final (missing assignments still get the window to turn in)."}
                  on={settings.retakeAssignments} onChange={on => update("retakeAssignments", on)} />
                <SwitchRow label="Quizzes" hint={settings.retakeQuizzes ? "A low quiz grade can be retaken in the window." : "Off: a low quiz grade is final."}
                  on={settings.retakeQuizzes} onChange={on => update("retakeQuizzes", on)} />
                <SwitchRow label="Tests" hint={settings.retakeTests ? "A low test grade can be retaken in the window." : "Off: a low test grade is final."}
                  on={settings.retakeTests} onChange={on => update("retakeTests", on)} />
                <p className="text-xs text-gray-400">Changes here update the retake windows of work that isn't paid out yet. Missing work always gets the window to turn it in.</p>
              </>
            : <p className="text-xs text-gray-400">Retakes are off: a grade is final once it's entered. Retake windows that are already open keep running.</p>}
        </div>

        <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 space-y-4">
          <div>
            <p className="text-xs text-gray-400 font-medium">PENALTIES</p>
            <p className="text-xs text-gray-400 mt-1">Taken away when work is graded <span className="font-semibold">below</span> the passing grade. Set 0 for no penalty.{settings.makeupWindow > 0 ? " A passing retake within the retake window reverses the penalty." : ""}</p>
          </div>
          {PENALTY_FIELDS.map(f => {
            const { prefix, suffix } = rewardAffixes(settings, "lost");
            return <NumberRow key={f.key} label={f.label} value={settings[f.key]} onChange={n => update(f.key, n)} prefix={prefix} suffix={suffix} />;
          })}
          <SwitchRow label="Penalize missing work"
            hint={settings.penalizeMissing ? "Missing work costs the same as a failing grade of its type." : "Off: missing work earns nothing but costs nothing."}
            on={settings.penalizeMissing} onChange={on => update("penalizeMissing", on)} />
          {settings.penalizeMissing && <p className="text-xs text-gray-400">Applies to work marked missing from now on; anything already marked missing isn't charged after the fact.</p>}
          <SwitchRow label="Missing or late work forfeits its reward"
            hint={settings.missingForfeits
              ? "Once work is missing (or the school marks it Late), turning it in helps the grade but pays nothing."
              : "Off: missing work that's turned in and passes still earns the reward."}
            on={settings.missingForfeits} onChange={on => update("missingForfeits", on)} />
          {settings.missingForfeits && <p className="text-xs text-gray-400">Also covers work that's missing right now. You can give one assignment its reward back from its edit screen.</p>}
          {settings.makeupWindow > 0 && (
            <SwitchRow label="Retakes only count inside the window"
              hint={settings.strictRetakeWindow
                ? "A passing retake after the retake window closed keeps the penalty."
                : "Off: a passing retake reverses the penalty whenever it's entered (until the work is paid out)."}
              on={settings.strictRetakeWindow} onChange={on => update("strictRetakeWindow", on)} />
          )}
        </div>

      <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 space-y-3">
        <p className="text-xs text-gray-400 font-medium">BONUS FEATURES</p>
        {BONUS_FIELDS.map(b => (
          <div key={b.key} className="flex items-center justify-between">
            <div><p className="text-sm font-medium text-gray-700">{b.label}</p><p className="text-xs text-gray-400">{b.desc}</p></div>
            <button onClick={() => update(b.key, !settings[b.key])}
              className={`w-12 h-6 rounded-full transition-all relative ${settings[b.key] ? "bg-indigo-600" : "bg-gray-200"}`}>
              <div className={`w-5 h-5 bg-white rounded-full absolute top-0.5 transition-all shadow ${settings[b.key] ? "left-6" : "left-0.5"}`} />
            </button>
          </div>
        ))}
      </div>

      </>}

      {tab === "payouts" && <>
      <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 space-y-3">
        <p className="text-xs text-gray-400 font-medium">PAYOUT SCHEDULE</p>
        {PAYOUT_SCHEDULES.map(p => (
          <button key={p.val} onClick={() => update("payoutSchedule", p.val)}
            className={`w-full text-left px-4 py-3 rounded-xl text-sm font-medium transition-all ${settings.payoutSchedule === p.val ? "bg-indigo-50 text-indigo-700 border border-indigo-200" : "bg-gray-50 text-gray-600 border border-transparent"}`}>
            {settings.payoutSchedule === p.val ? "✅ " : ""}{p.label}
          </button>
        ))}
      </div>


        <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 space-y-4">
          <div>
            <p className="text-xs text-gray-400 font-medium">HOLDBACK</p>
            <p className="text-xs text-gray-400 mt-1">Kept back from every payout to cover penalties on work that's still coming in. Choose a fixed amount or a percentage of the balance.</p>
          </div>
          <NumberRow label="Hold back" value={settings.holdback} onChange={n => update("holdback", n)} suffix={settings.holdbackType === "percent" ? "of balance" : "each payout"}
            max={settings.holdbackType === "percent" ? 100 : undefined}>
            <div className="flex rounded-lg overflow-hidden border border-gray-200 mr-1" role="group" aria-label="Holdback is a fixed amount or a percentage">
              {(["amount", "percent"] as const).map(t => (
                <button key={t} onClick={() => switchHoldbackType(t)} aria-pressed={settings.holdbackType === t}
                  className={`px-2.5 py-1 text-xs font-semibold ${settings.holdbackType === t ? "bg-indigo-600 text-white" : "bg-gray-100 text-gray-600"}`}>{t === "amount" ? unit : "%"}</button>
              ))}
            </div>
          </NumberRow>
          {settings.holdbackType === "percent" && (
            <p className="text-xs text-gray-400">The holdback is that percentage of the balance at the moment a payout is requested (for example 20% of a {settings.rewardType === "money" ? "$119" : "119"} balance holds back {settings.rewardType === "money" ? "$23.80" : "23.8"}).</p>
          )}
        </div>
      </>}

      {tab === "family" && <>
      <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 space-y-3">
        <p className="text-xs text-gray-400 font-medium">ACCOUNT ACCESS</p>
        {resetError && <p className="text-sm text-red-500">{resetError}</p>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-5">
          {([
            { role: "parent", title: "Parents", people: parents, empty: "No parent accounts." },
            { role: "student", title: "Students", people: students, empty: "No students yet." },
          ] as const).map(col => (
            <div key={col.role} className="flex flex-col gap-3">
              <p className="text-sm font-semibold text-gray-700 border-b border-gray-100 pb-1">{col.title}</p>
              {col.people.length === 0 && <p className="text-xs text-gray-400">{col.empty}</p>}
              {col.people.map(a => {
                // Students: any parent. Parents: admins only, never the owner, and only the owner resets another admin.
                const canReset = a.id !== user.id && (a.role === "student" || (user.isAdmin && !a.isOwner && (!a.isAdmin || !!user.isOwner)));
                return (
                  <div key={a.id} className="flex items-start gap-3">
                    {/* Students pick their own picture on their Profile page (Oct 21, 2026). */}
                    {a.role === "student" ? (
                      <Avatar avatar={a.avatar} name={a.name} size={44} />
                    ) : (
                      <Avatar avatar={null} name={a.name} size={44} muted />
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-gray-700">
                        {a.name}
                        {a.isAdmin && <span className="ml-1 text-xs bg-indigo-100 text-indigo-700 px-1.5 py-0.5 rounded-full font-semibold">{a.isOwner ? "Owner" : "Admin"}</span>}
                      </p>
                      <p className="text-xs text-gray-400 truncate">{a.email}</p>
                      {a.role === "student" && (
                        editingStart === a.id ? (
                          <div className="mt-1.5 space-y-1.5">
                            <label htmlFor={`start-${a.id}`} className="block text-xs font-medium text-gray-500">Rewards start on</label>
                            <input id={`start-${a.id}`} type="date" max={new Date().toLocaleDateString("en-CA")} value={startDraft}
                              onChange={e => setStartDraft(e.target.value)}
                              className="border border-gray-200 rounded-lg px-2 py-1 text-xs" />
                            <p className="text-xs text-gray-400">Applies to work added from now on; nothing already entered is re-priced.</p>
                            {startError && <p className="text-xs text-red-500">{startError}</p>}
                            <div className="flex gap-2">
                              <button onClick={() => handleSaveStart(a.id)} disabled={!startDraft || savingStart}
                                className="text-xs bg-indigo-600 text-white px-3 py-1.5 rounded-lg font-medium disabled:opacity-40">{savingStart ? "Saving…" : "Save"}</button>
                              <button onClick={() => setEditingStart(null)} className="text-xs text-gray-500 px-2">Cancel</button>
                            </div>
                          </div>
                        ) : (
                          <p className="text-xs text-gray-500 mt-0.5">
                            Rewards start: {a.rewardsStartDate ? formatDay(a.rewardsStartDate) : "not set (asked on first import)"}
                            {" · "}
                            <button onClick={() => { setEditingStart(a.id); setStartDraft(a.rewardsStartDate ?? ""); setStartError(null); }}
                              className="text-indigo-600 font-medium">Change</button>
                          </p>
                        )
                      )}
                      {a.role === "parent" && user.isOwner && !a.isOwner && (
                        <div className="mt-1.5">
                          <button onClick={() => setConfirmAdmin({ id: a.id, name: a.name, admin: !a.isAdmin })} disabled={adminSaving === a.id}
                            className="text-xs text-indigo-600 font-medium disabled:opacity-40">
                            {a.isAdmin ? "Remove admin" : "Make admin"}
                          </button>
                          {adminError?.id === a.id && <p className="text-xs text-red-500">{adminError.message}</p>}
                        </div>
                      )}
                      {a.role === "student" && (
                        <div className="mt-1.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-gray-600">Allow email alerts</p>
                            <p className="text-xs text-gray-400">
                              {a.emailAlertsAllowed === false
                                ? `Off: no alert emails go to ${a.name.split(" ")[0]}. Your own alerts aren't affected.`
                                : `${a.name.split(" ")[0]} can turn on their own alerts in Alerts → Settings.`}
                            </p>
                            {alertsError?.id === a.id && <p className="text-xs text-red-500">{alertsError.message}</p>}
                          </div>
                          <button role="switch" aria-checked={a.emailAlertsAllowed !== false} aria-label={`Allow email alerts for ${a.name}`}
                            disabled={alertsSaving === a.id}
                            onClick={() => handleToggleEmailAlerts(a.id, a.emailAlertsAllowed === false)}
                            className={`w-12 h-6 rounded-full transition-all relative shrink-0 disabled:opacity-50 ${a.emailAlertsAllowed !== false ? "bg-emerald-700" : "bg-gray-200"}`}>
                            <div className={`w-5 h-5 bg-white rounded-full absolute top-0.5 transition-all shadow ${a.emailAlertsAllowed !== false ? "left-6" : "left-0.5"}`} />
                          </button>
                        </div>
                      )}
                      {a.role === "student" && (
                        <div className="mt-1.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-gray-600">Allow messaging</p>
                            <p className="text-xs text-gray-400">
                              {a.messagingAllowed === false
                                ? `Off: ${a.name.split(" ")[0]} has no Messages tab and nobody can post. Past messages are kept.`
                                : `${a.name.split(" ")[0]} and the family's parents share one chat under Messages.`}
                            </p>
                            {messagingError?.id === a.id && <p className="text-xs text-red-500">{messagingError.message}</p>}
                          </div>
                          <button role="switch" aria-checked={a.messagingAllowed !== false} aria-label={`Allow messaging for ${a.name}`}
                            disabled={messagingSaving === a.id}
                            onClick={() => handleToggleMessaging(a.id, a.messagingAllowed === false)}
                            className={`w-12 h-6 rounded-full transition-all relative shrink-0 disabled:opacity-50 ${a.messagingAllowed !== false ? "bg-emerald-700" : "bg-gray-200"}`}>
                            <div className={`w-5 h-5 bg-white rounded-full absolute top-0.5 transition-all shadow ${a.messagingAllowed !== false ? "left-6" : "left-0.5"}`} />
                          </button>
                        </div>
                      )}
                      {canReset && (
                        <button
                          onClick={() => handleReset(a.id)}
                          disabled={resettingId === a.id}
                          className="mt-1.5 text-xs bg-indigo-50 text-indigo-700 px-3 py-1.5 rounded-lg font-medium disabled:opacity-40"
                        >
                          {resettingId === a.id ? "Resetting…" : "Reset Password"}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
              {user.isAdmin && (
                <button
                  onClick={() => { setAddRole(col.role); setAddError(null); }}
                  className="mt-auto w-full text-sm text-indigo-600 font-medium border border-dashed border-indigo-200 rounded-xl py-2.5"
                >
                  + Add {col.role === "parent" ? "Parent" : "Student"} Account
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      </>}

      {tab === "account" && <>
        <AppearanceCard />
        <AccentCard role="parent" accent={user.accent ?? null} onSaved={onAccentSaved} />

        <ChangePasswordCard />
      </>}

      {showSave && (
        <div className="sticky bottom-2 z-10 space-y-2">
          {saveError && <p className="text-sm text-red-500 text-center bg-white rounded-xl py-1 shadow">{saveError}</p>}
          {repriceNote && <p className="text-sm text-green-700 text-center bg-white rounded-xl py-1 shadow">{repriceNote}</p>}
          <button
            onClick={handleSave}
            disabled={saving}
            className="w-full bg-indigo-600 text-white py-3 rounded-xl font-semibold text-sm shadow-lg disabled:opacity-40"
          >
            {saving ? "Saving…" : saved ? "✓ Saved!" : "Save Settings"}
          </button>
        </div>
      )}

      {askReprice && (
        <RepriceModal
          onClose={() => setAskReprice(false)}
          onApplied={() => { setRepriceNote("✓ Recalculated. The new amounts show on the Balance page."); onRewardsRecalculated(); }}
        />
      )}

      {confirmAdmin && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white w-full max-w-md max-h-full overflow-y-auto rounded-3xl p-6 space-y-4">
            <h2 className="text-lg font-bold text-gray-800">
              {confirmAdmin.admin ? `Make ${confirmAdmin.name} an admin?` : `Remove ${confirmAdmin.name}'s admin access?`}
            </h2>
            <p className="text-sm text-gray-600">
              {confirmAdmin.admin
                ? "Admins can set rewards by hand, add balance adjustments, add parent and student accounts, and reset passwords of parents who aren't admins. Only you, the owner, can make or remove admins, and nobody can reset your password."
                : "They keep their parent account but lose the admin abilities."}
            </p>
            <p className="text-xs text-gray-400">Every parent gets an email about this change.</p>
            <div className="flex gap-2">
              <button onClick={() => handleSetAdmin(confirmAdmin.id, confirmAdmin.admin)} disabled={adminSaving !== null}
                className="flex-1 bg-indigo-600 text-white py-2.5 rounded-xl text-sm font-semibold disabled:opacity-40">
                {adminSaving ? "Saving…" : confirmAdmin.admin ? "Make admin" : "Remove admin"}
              </button>
              <button onClick={() => setConfirmAdmin(null)} className="flex-1 bg-white text-gray-600 py-2.5 rounded-xl text-sm border border-gray-200">Cancel</button>
            </div>
          </div>
        </div>
      )}

      {resetResult && (
        <div className="fixed inset-0 bg-black/40 flex items-end z-50">
          <div className="bg-white w-full rounded-t-3xl p-6 space-y-4">
            <h2 className="text-lg font-bold text-gray-800">Password Reset</h2>
            <p className="text-sm text-gray-500">
              New temporary password for <span className="font-semibold">{resetResult.name}</span> ({resetResult.email}).
              Write it down now — it won't be shown again, and they'll be signed out of any active session.
            </p>
            <div className="bg-indigo-50 rounded-2xl p-4 text-center">
              <p className="text-2xl font-bold text-indigo-700 tracking-wide font-mono">{resetResult.password}</p>
            </div>
            <button
              onClick={() => setResetResult(null)}
              className="w-full bg-indigo-600 text-white py-3 rounded-xl font-semibold text-sm"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {addRole && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white w-full max-w-md rounded-3xl p-6 space-y-4">
            <h2 className="text-lg font-bold text-gray-800">Add {addRole === "parent" ? "Parent" : "Student"} Account</h2>
            {addError && <p className="text-sm text-red-500">{addError}</p>}
            <input
              placeholder="Name"
              value={addName}
              onChange={e => setAddName(e.target.value)}
              className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
            />
            <input
              type="email"
              placeholder="Email"
              value={addEmail}
              onChange={e => setAddEmail(e.target.value)}
              className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
            />
            <button
              onClick={handleAddAccount}
              disabled={adding || !addName.trim() || !addEmail.trim()}
              className="w-full bg-indigo-600 text-white py-3 rounded-xl font-semibold text-sm disabled:opacity-40"
            >
              {adding ? "Adding…" : `Add ${addRole === "parent" ? "Parent" : "Student"}`}
            </button>
            <button onClick={() => setAddRole(null)} className="w-full text-gray-400 text-sm">Cancel</button>
          </div>
        </div>
      )}

      {addResult && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white w-full max-w-md rounded-3xl p-6 space-y-4">
            <h2 className="text-lg font-bold text-gray-800">{addResult.role === "student" ? "Student" : "Parent"} Account Created</h2>
            <p className="text-sm text-gray-500">
              Temporary password for <span className="font-semibold">{addResult.name}</span> ({addResult.email}).
              Write it down now — it won't be shown again. They should log in and set their own password{addResult.role === "student" ? " from their Profile tab" : " from Settings"}.
            </p>
            <div className="bg-indigo-50 rounded-2xl p-4 text-center">
              <p className="text-2xl font-bold text-indigo-700 tracking-wide font-mono">{addResult.password}</p>
            </div>
            <button
              onClick={() => setAddResult(null)}
              className="w-full bg-indigo-600 text-white py-3 rounded-xl font-semibold text-sm"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
