import { useEffect, useMemo, useRef, useState } from "react";

type DashboardSummary = {
  totalMinutes: number;
  expectedMinutes: number;
  workdayCount: number;
  plannedWorkdayCount?: number;
  plannedMinutes?: number;
  missingCount: number;
  forecastMinutes: number | null;
};

type DashboardResponse = {
  summary: DashboardSummary;
  labor: { legalOvertimeMinutes: number | null };
};

type Props = { month: string; refreshKey: string };

const formatMinutes = (value: number | null) => {
  if (value === null) return "—";
  const sign = value < 0 ? "-" : "";
  const absolute = Math.abs(Math.round(value));
  return `${sign}${Math.floor(absolute / 60)}時間${absolute % 60}分`;
};

function AnimatedMinutes({ value, animate }: { value: number | null; animate: boolean }) {
  const target = value ?? 0;
  const previous = useRef<number | null>(null);
  const [display, setDisplay] = useState(target);

  useEffect(() => {
    if (value === null || previous.current === null || !animate || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      previous.current = value;
      setDisplay(target);
      return;
    }
    const from = previous.current;
    const started = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const progress = Math.min(1, (now - started) / 420);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(from + (target - from) * eased);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    previous.current = value;
    return () => cancelAnimationFrame(frame);
  }, [value, target, animate]);

  return <>{value === null ? "算出不能" : formatMinutes(display)}</>;
}

function AnimatedCount({ value, animate }: { value: number; animate: boolean }) {
  const previous = useRef<number | null>(null);
  const [display, setDisplay] = useState(value);
  useEffect(() => {
    if (previous.current === null || !animate || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      previous.current = value;
      setDisplay(value);
      return;
    }
    const from = previous.current;
    const started = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const progress = Math.min(1, (now - started) / 360);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(from + (value - from) * eased);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    previous.current = value;
    return () => cancelAnimationFrame(frame);
  }, [value, animate]);
  return <>{Math.round(display)}日</>;
}

export function KpiSummaryStrip({ month, refreshKey }: Props) {
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [animateValues, setAnimateValues] = useState(false);
  const [changedKeys, setChangedKeys] = useState<Record<string, boolean>>({});
  const lastLoadedMonth = useRef<string | null>(null);
  const previousData = useRef<DashboardResponse | null>(null);
  const [subjectUserId, setSubjectUserId] = useState(() => new URLSearchParams(window.location.search).get("subjectUserId") ?? "");

  useEffect(() => {
    const sync = () => setSubjectUserId(new URLSearchParams(window.location.search).get("subjectUserId") ?? "");
    window.addEventListener("attendance-context-change", sync);
    window.addEventListener("popstate", sync);
    return () => { window.removeEventListener("attendance-context-change", sync); window.removeEventListener("popstate", sync); };
  }, []);

  useEffect(() => {
    let active = true;
    const sameMonth = lastLoadedMonth.current === month;
    setAnimateValues(lastLoadedMonth.current === null || lastLoadedMonth.current === month);
    setLoading(true);
    setError(false);
    const subjectQuery = subjectUserId ? `&subjectUserId=${encodeURIComponent(subjectUserId)}` : "";
    fetch(`/api/v1/dashboard?preset=month&start=${encodeURIComponent(month)}${subjectQuery}`)
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error?.message ?? "勤務集計を取得できませんでした");
        return body as DashboardResponse;
      })
      .then((next) => {
        if (active) {
          const previous = previousData.current;
          setChangedKeys(sameMonth && previous ? {
            actual: previous.summary.totalMinutes !== next.summary.totalMinutes,
            expected: previous.summary.expectedMinutes !== next.summary.expectedMinutes,
            forecast: previous.summary.forecastMinutes !== next.summary.forecastMinutes,
            planned: previous.summary.plannedMinutes !== next.summary.plannedMinutes || previous.summary.plannedWorkdayCount !== next.summary.plannedWorkdayCount,
            overtime: previous.labor.legalOvertimeMinutes !== next.labor.legalOvertimeMinutes,
            missing: previous.summary.missingCount !== next.summary.missingCount,
          } : {});
          previousData.current = next;
          setData(next);
          lastLoadedMonth.current = month;
        }
      })
      .catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [month, refreshKey, subjectUserId]);

  const values = useMemo(() => {
    if (!data) return null;
    const summary = data.summary;
    const difference = summary.totalMinutes - summary.expectedMinutes;
    const progress = summary.expectedMinutes > 0 ? summary.totalMinutes / summary.expectedMinutes * 100 : null;
    return { summary, difference, progress, overtime: data.labor.legalOvertimeMinutes };
  }, [data]);

  if (loading && !data) return <div className="attendance-kpi-summary attendance-kpi-skeleton" aria-label="勤務集計を読み込み中"><i /><i /><i /><i /><i /><i /></div>;
  if (error && !data) return <p className="attendance-kpi-error" role="status">勤務集計を表示できません。</p>;
  if (!values) return null;

  const { summary, difference, progress, overtime } = values;
  const plannedMinutes = summary.plannedMinutes ?? 0;
  const actualWidth = progress === null ? 0 : Math.min(summary.totalMinutes / summary.expectedMinutes * 100, 100);
  const plannedWidth = progress === null ? 0 : Math.min((summary.totalMinutes + plannedMinutes) / summary.expectedMinutes * 100, 100);
  const itemClass = (key: string, extra = "") => `attendance-kpi-item${changedKeys[key] ? " is-updated" : ""}${extra}`;

  return <section className="attendance-kpi-summary" aria-label={`${month}の勤務サマリー`}>
    <div className={itemClass("actual")} title="対象年月に確定した勤務実績の合計です。"><span>確定勤務時間</span><strong><AnimatedMinutes value={summary.totalMinutes} animate={animateValues} /></strong><small>確定勤務日数 <AnimatedCount value={summary.workdayCount} animate={animateValues} /></small></div>
    <div className={itemClass("expected")} title="対象年月の所定勤務時間です。未設定の場合は算出できません。"><span>月間所定勤務時間</span><strong><AnimatedMinutes value={summary.expectedMinutes || null} animate={animateValues} /></strong><small>所定勤務時間の基準</small></div>
    <div className={itemClass("forecast")} title="確定実績と登録済み予定をもとにした月末着地予測です。"><span>月末着地予測</span><strong><AnimatedMinutes value={summary.forecastMinutes} animate={animateValues} /></strong><small>所定との差分 {formatMinutes(summary.forecastMinutes === null ? null : summary.forecastMinutes - summary.expectedMinutes)}</small></div>
    <div className={itemClass("planned")} title="未来日に登録されている勤務予定です。確定実績には含めません。"><span>登録済み勤務予定</span><strong><AnimatedMinutes value={plannedMinutes} animate={animateValues} /></strong><small>{summary.plannedWorkdayCount ?? 0}日分</small></div>
    <div className={itemClass("overtime", overtime !== null && overtime > 0 ? " is-warning" : "")} title="既存の労務分析と同じ参考集計です。法的な確定判定ではありません。"><span>法定時間外労働（参考値）</span><strong><AnimatedMinutes value={overtime} animate={animateValues} /></strong><small>労務分析と同じ基準</small></div>
    <div className={itemClass("missing", summary.missingCount > 0 ? " is-warning" : "")} title="経過した所定勤務日のうち、実績が未登録の日数です。未来日は対象外です。"><span>勤務実績未登録</span><strong><AnimatedCount value={summary.missingCount} animate={animateValues} /></strong><small>未来日の未登録は対象外</small></div>
    <div className="attendance-kpi-progress" title="確定勤務時間を月間所定勤務時間で割った進捗です。登録完了率や法的適合性ではありません。"><div><span>月間勤務時間の進捗</span><strong>{progress === null ? "算出不能" : `${progress.toFixed(1)}%`}</strong></div>{progress !== null && <div className="attendance-progress-track"><i className="attendance-progress-planned" style={{ width: `${plannedWidth}%` }} /><i className="attendance-progress-actual" style={{ width: `${actualWidth}%` }} /></div>}<small>{formatMinutes(summary.totalMinutes)} / {formatMinutes(summary.expectedMinutes)} ・ 予定 {formatMinutes(plannedMinutes)}</small></div>
  </section>;
}
