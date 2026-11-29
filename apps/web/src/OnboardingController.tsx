import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

type User = { displayName: string; role: "system_admin" | "system_operator" | "verifier" | "member"; accountCategory?: "ABC" | "Bees" | "ABCS" | "SP" | null };
type Onboarding = { enabled: boolean; required: boolean; status: "pending" | "in_progress" | "deferred" | "completed"; currentStep: string; tourVersion: string };
type Step = { id: string; title: string; description: string; route: string; selector: string; placement: "top" | "bottom" | "right"; available: (user: User) => boolean };

const steps: Step[] = [
  { id: "dashboard", title: "ダッシュボード", description: "勤務時間や提出状況など、日々の状況を確認できます。", route: "/dashboard", selector: "[data-tour='dashboard'], main.page", placement: "bottom", available: () => true },
  { id: "attendance", title: "勤怠入力", description: "勤怠実績、休暇、経費などの入力をここから行います。", route: "/attendance", selector: "[data-tour='attendance'], .attendance-page, [data-tour='attendance-work']", placement: "bottom", available: () => true },
  { id: "leave", title: "休暇・申請", description: "休暇・遅刻・早退の申請を確認できます。", route: "/attendance", selector: "[data-tour='attendance-leave'], button", placement: "bottom", available: (user) => user.accountCategory !== "SP" },
  { id: "monthly", title: "月次報告書", description: "月次の報告書を入力・確認できます。", route: "/attendance", selector: "[data-tour='attendance-report'], button", placement: "bottom", available: (user) => !["ABC", "Bees", "ABCS"].includes(user.accountCategory ?? "") },
  { id: "announcements", title: "お知らせ", description: "全体のお知らせや提出に関する案内を確認できます。", route: "/announcements", selector: "[data-tour='announcements'], .announcements-page", placement: "bottom", available: () => true },
  { id: "notifications", title: "通知ベル", description: "新しいお知らせの未読件数をヘッダーから確認できます。", route: "/dashboard", selector: ".notification-bell", placement: "bottom", available: () => true },
  { id: "admin", title: "管理機能", description: "権限のある管理機能は管理メニューから利用できます。", route: "/admin", selector: "[data-tour='admin'], .admin-grid", placement: "bottom", available: (user) => user.role !== "member" },
  { id: "maintenance", title: "メンテナンス管理", description: "システム管理者・システム作業者はサービス停止予定を管理できます。", route: "/admin/maintenance", selector: "[data-tour='maintenance'], .maintenance-admin-page", placement: "bottom", available: (user) => user.role === "system_admin" || user.role === "system_operator" },
];

function api<T>(url: string, init?: RequestInit): Promise<T> {
  return fetch(url, init).then(async (response) => { const body = await response.json().catch(() => null); if (!response.ok) throw new Error(body?.error?.message ?? "処理に失敗しました"); return body as T; });
}

function usePath() { const [path, setPath] = useState(window.location.pathname); useEffect(() => { const onChange = () => setPath(window.location.pathname); window.addEventListener("popstate", onChange); return () => window.removeEventListener("popstate", onChange); }, []); return path; }
function go(path: string) { window.history.pushState({}, "", path); window.dispatchEvent(new PopStateEvent("popstate")); }

export function OnboardingController({ children }: { children: ReactNode }) {
  const path = usePath();
  const [user, setUser] = useState<User | null>(null);
  const [state, setState] = useState<Onboarding | null>(null);
  const [welcome, setWelcome] = useState(false);
  const [tour, setTour] = useState(false);
  const [complete, setComplete] = useState(false);
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [targetMissing, setTargetMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const frame = useRef<number | null>(null);
  const eligibleRoute = path !== "/login" && path !== "/account/2fa" && path !== "/maintenance";

  useEffect(() => {
    if (!eligibleRoute || state || welcome || tour || complete) return;
    let cancelled = false;
    Promise.all([api<{ user: User }>("/api/v1/auth/me"), api<{ onboarding: Onboarding; shouldShow: boolean }>("/api/v1/onboarding/status")]).then(([me, result]) => {
      if (cancelled) return;
      setUser(me.user); setState(result.onboarding);
      const deferred = window.sessionStorage.getItem("timesheet-onboarding-deferred") === "1";
      if (result.shouldShow && !deferred) setWelcome(true);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [eligibleRoute, state, welcome, tour, complete]);

  const visibleSteps = useMemo(() => user ? steps.filter((step) => step.available(user)) : [], [user]);
  const current = visibleSteps[index];

  useEffect(() => {
    if (!tour || !current) return;
    if (path !== current.route) { go(current.route); return; }
    let attempts = 0;
    const find = () => {
      const target = document.querySelector(current.selector) as HTMLElement | null;
      if (target) { target.scrollIntoView({ block: "center", behavior: "smooth" }); setRect(target.getBoundingClientRect()); setTargetMissing(false); return; }
      attempts += 1;
      if (attempts < 20) frame.current = window.setTimeout(find, 80) as unknown as number;
      else { setRect(null); setTargetMissing(true); }
    };
    find();
    const update = () => { const target = document.querySelector(current.selector); if (target) setRect(target.getBoundingClientRect()); };
    window.addEventListener("resize", update); window.addEventListener("scroll", update, true);
    return () => { if (frame.current) window.clearTimeout(frame.current); window.removeEventListener("resize", update); window.removeEventListener("scroll", update, true); };
  }, [tour, current?.id, path]);

  const update = async (action: "start" | "progress" | "defer" | "complete", step = current?.id ?? "") => { setBusy(true); try { const result = await api<{ onboarding: Onboarding }>("/api/v1/onboarding/progress", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, currentStep: step }) }); setState(result.onboarding); return true; } catch { return false; } finally { setBusy(false); } };
  const start = async () => { if (!visibleSteps.length || !(await update("start", visibleSteps[0].id))) return; setWelcome(false); setTour(true); setIndex(0); };
  const later = async () => { if (state?.required || !(await update("defer"))) return; window.sessionStorage.setItem("timesheet-onboarding-deferred", "1"); setWelcome(false); setTour(false); };
  const next = async () => { if (index >= visibleSteps.length - 1) { if (await update("complete")) { setTour(false); setComplete(true); } return; } const nextIndex = index + 1; if (await update("progress", visibleSteps[nextIndex].id)) setIndex(nextIndex); };
  const back = async () => { if (index === 0) return; const nextIndex = index - 1; if (await update("progress", visibleSteps[nextIndex].id)) setIndex(nextIndex); };
  if (!eligibleRoute || (!welcome && !tour && !complete)) return <>{children}</>;
  return <><div aria-hidden={welcome || tour || complete}>{children}</div>{welcome && <div className="onboarding-backdrop"><section className="onboarding-welcome" role="dialog" aria-modal="true" aria-labelledby="onboarding-title"><div className="onboarding-logo">T</div><span className="onboarding-kicker">WELCOME</span><h1 id="onboarding-title">{user?.displayName}さん、ようこそ</h1><p>Timesheet Portalの基本機能を短いツアーでご案内します。</p><div className="onboarding-progress"><span style={{ width: `${Math.max(12, 100 / Math.max(1, visibleSteps.length))}%` }} /></div><small>全{visibleSteps.length}ステップ</small><div className="form-actions"><button className="secondary-button" type="button" onClick={() => void later()} disabled={busy || state?.required}>後で確認する</button><button className="primary-button" type="button" onClick={() => void start()} disabled={busy}>{busy ? "準備中…" : "ツアーを始める"}</button></div></section></div>}{tour && <div className="onboarding-tour" role="dialog" aria-modal="true" aria-labelledby="tour-title"><div className="tour-overlay" />{rect && <div className="tour-spotlight" style={{ top: rect.top - 6, left: rect.left - 6, width: rect.width + 12, height: rect.height + 12 }} /> }<section className={`tour-popover tour-${current?.placement ?? "bottom"}${targetMissing ? " tour-target-missing" : ""}`} style={rect ? { top: current?.placement === "top" ? Math.max(16, rect.top - 190) : Math.min(window.innerHeight - 220, rect.bottom + 16), left: Math.min(Math.max(16, rect.left), Math.max(16, window.innerWidth - 380)) } : undefined}><small>STEP {index + 1} / {visibleSteps.length}</small><h2 id="tour-title">{current?.title}</h2><p>{current?.description}</p>{targetMissing && <p className="field-help">この画面では対象機能を確認できないため、説明のみ表示しています。</p>}<div className="onboarding-progress"><span style={{ width: `${((index + 1) / Math.max(1, visibleSteps.length)) * 100}%` }} /></div><div className="form-actions"><button className="secondary-button" type="button" onClick={() => void back()} disabled={busy || index === 0}>戻る</button>{!state?.required && <button className="text-button" type="button" onClick={() => void later()} disabled={busy}>後で確認する</button>}<button className="primary-button" type="button" onClick={() => void next()} disabled={busy}>{index === visibleSteps.length - 1 ? "完了" : "次へ"}</button></div></section></div>}{complete && <div className="onboarding-backdrop"><section className="onboarding-welcome onboarding-complete" role="dialog" aria-modal="true"><div className="onboarding-complete-icon">✓</div><h1>準備が整いました</h1><p>基本機能の確認が完了しました。さっそく利用を開始できます。</p><button className="primary-button" type="button" onClick={() => setComplete(false)}>利用を開始する</button></section></div>}</>;
}
