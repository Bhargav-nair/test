import { useEffect, useMemo, useState } from 'react';
import {
  explainCounterfactualWithAi,
  suggestCounterfactualWithAi,
} from '../ai/provider';
import { IconSparkle } from '../components/Icons';
import { recomputeCounterfactual } from '../engine/engine';
import type { ActivityType, DailyLog, SystemId } from '../engine/types';
import { useTwinStore } from '../store/useTwinStore';

const SYSTEM_IDS: SystemId[] = [
  'nervous',
  'cardiovascular',
  'muscular',
  'respiratory',
  'digestive',
  'skeletal',
];

export function WhatIfScreen() {
  const logs = useTwinStore((s) => s.logs);
  const aiStatus = useTwinStore((s) => s.aiStatus);

  // Default to the deepest exam-crunch day if present, else middle day
  const defaultIdx = useMemo(() => {
    if (logs.length === 0) return 0;
    let minIdx = 0;
    let minSleep = logs[0]!.sleep.durationHours;
    for (let i = 1; i < logs.length; i++) {
      if (logs[i]!.sleep.durationHours < minSleep) {
        minSleep = logs[i]!.sleep.durationHours;
        minIdx = i;
      }
    }
    return minIdx;
  }, [logs]);

  const [editIdx, setEditIdx] = useState<number>(defaultIdx);
  const safeIdx = Math.min(Math.max(0, editIdx), Math.max(0, logs.length - 1));
  const originalDay = logs[safeIdx];

  const [sleepHours, setSleepHours] = useState<number>(8.2);
  const [caffeineHour, setCaffeineHour] = useState<number>(11.5);
  const [sittingHours, setSittingHours] = useState<number>(6.0);
  const [activeMinutes, setActiveMinutes] = useState<number>(40);
  const [activityType, setActivityType] = useState<ActivityType>('mobility');
  const [waterLiters, setWaterLiters] = useState<number>(2.6);
  const [stress, setStress] = useState<number>(4);
  const [goalInput, setGoalInput] = useState<string>('');
  const [aiNote, setAiNote] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState<boolean>(false);

  useEffect(() => {
    if (!originalDay) return;
    setSleepHours(Math.min(9.0, Math.max(originalDay.sleep.durationHours + 2.0, 7.8)));
    setCaffeineHour(Math.min(originalDay.nutrition.lastCaffeineHour, 12.0));
    setSittingHours(Math.max(4.0, originalDay.movement.sittingHours - 3.0));
    setActiveMinutes(Math.max(35, originalDay.movement.activeMinutes));
    setActivityType(originalDay.movement.activityType === 'rest' ? 'mobility' : originalDay.movement.activityType);
    setWaterLiters(Math.max(2.5, originalDay.nutrition.waterLiters));
    setStress(Math.max(3, originalDay.mind.stress - 2));
  }, [originalDay]);

  const result = useMemo(() => {
    if (!originalDay) return null;
    const editedLog: DailyLog = {
      ...originalDay,
      sleep: {
        ...originalDay.sleep,
        durationHours: sleepHours,
        quality: sleepHours >= 7.5 ? 4 : originalDay.sleep.quality,
      },
      movement: {
        ...originalDay.movement,
        activeMinutes,
        activityType,
        sittingHours,
      },
      nutrition: {
        ...originalDay.nutrition,
        waterLiters,
        lastCaffeineHour: caffeineHour,
      },
      mind: {
        ...originalDay.mind,
        stress,
      },
    };
    return recomputeCounterfactual(logs, safeIdx, editedLog, 14);
  }, [
    logs,
    safeIdx,
    originalDay,
    sleepHours,
    caffeineHour,
    sittingHours,
    activeMinutes,
    activityType,
    waterLiters,
    stress,
  ]);

  if (!originalDay || !result) {
    return (
      <section className="panel-section">
        <h1>What-if counterfactuals need logged days</h1>
        <p style={{ color: 'var(--ink-muted)' }}>
          Load the 30-day demo or log at least one day to test downstream habit counterfactuals.
        </p>
      </section>
    );
  }

  const startSlice = safeIdx;
  const endSlice = Math.min(result.baseline.length, safeIdx + 15);
  const baseWindow = result.baseline.slice(startSlice, endSlice);
  const cfWindow = result.counterfactual.slice(startSlice, endSlice);

  // SVG chart coordinates (560 x 220)
  const W = 560;
  const H = 220;
  const PAD_L = 36;
  const PAD_R = 16;
  const PAD_T = 18;
  const PAD_B = 28;
  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;
  const xAt = (i: number) =>
    PAD_L + (baseWindow.length <= 1 ? 0 : (i / (baseWindow.length - 1)) * plotW);
  const yAt = (score: number) => PAD_T + ((100 - score) / 100) * plotH;

  const baseLine = baseWindow
    .map((s, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(s.vitals.recovery).toFixed(1)}`)
    .join(' ');
  const cfLine = cfWindow
    .map((s, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(s.vitals.recovery).toFixed(1)}`)
    .join(' ');

  // Uncertainty polygon around counterfactual
  const upperPts = cfWindow.map(
    (s, i) => `${xAt(i).toFixed(1)},${yAt(Math.min(100, s.vitals.recovery + s.uncertaintyWidth)).toFixed(1)}`,
  );
  const lowerPts = [...cfWindow]
    .reverse()
    .map(
      (s, revI) => {
        const i = cfWindow.length - 1 - revI;
        return `${xAt(i).toFixed(1)},${yAt(Math.max(0, s.vitals.recovery - s.uncertaintyWidth)).toFixed(1)}`;
      },
    );
  const bandPolygon = [...upperPts, ...lowerPts].join(' ');

  const peakDeltaRecovery = cfWindow.reduce((best, s, i) => {
    const diff = s.vitals.recovery - (baseWindow[i]?.vitals.recovery ?? s.vitals.recovery);
    return Math.abs(diff) > Math.abs(best) ? diff : best;
  }, 0);

  const handleSuggestGoal = async (goalText: string) => {
    if (!goalText.trim()) return;
    setAiBusy(true);
    setAiNote(null);
    try {
      const suggestion = await suggestCounterfactualWithAi(goalText, originalDay, aiStatus);
      setSleepHours(suggestion.sleepHours);
      setCaffeineHour(suggestion.caffeineHour);
      setSittingHours(suggestion.sittingHours);
      setActiveMinutes(suggestion.activeMinutes);
      setActivityType(suggestion.activityType);
      setWaterLiters(suggestion.waterLiters);
      setStress(suggestion.stress);
      setAiNote(suggestion.explanation);
    } finally {
      setAiBusy(false);
    }
  };

  const handleExplainCurve = async () => {
    setAiBusy(true);
    setAiNote('');
    try {
      const res = await explainCounterfactualWithAi(
        originalDay.date,
        peakDeltaRecovery,
        result.deltas,
        aiStatus,
        (partial) => setAiNote(partial),
      );
      setAiNote(res.text);
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <div className="today-grid">
      {/* Left: Counterfactual Trajectory Chart + System Deltas */}
      <section className="panel-section" aria-label="Counterfactual 14-day timeline">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.625rem' }}>
          <div>
            <h1 style={{ fontSize: '1.35rem', fontWeight: 700 }}>What-If Counterfactual Timeline</h1>
            <p style={{ fontSize: '0.88rem', color: 'var(--ink-muted)' }}>
              Pick any past day, rewrite its habits, and inspect the recomputed 14-day downstream recovery path.
            </p>
          </div>
          <span className={`band-badge ${peakDeltaRecovery >= 0 ? 'band-thriving' : 'band-strained'}`}>
            Peak recovery delta: {peakDeltaRecovery >= 0 ? '+' : ''}
            {peakDeltaRecovery.toFixed(1)} pts
          </span>
        </div>

        <label className="field-label">
          <span className="field-header">
            <span>Target past day to alter</span>
            <span className="numeral">
              {originalDay.date} (Logged sleep {originalDay.sleep.durationHours} h)
            </span>
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(0, logs.length - 1)}
            step={1}
            value={safeIdx}
            onChange={(e) => setEditIdx(Number(e.target.value))}
          />
        </label>

        {/* Trajectory Chart */}
        <div
          style={{
            background: 'var(--bg-paper)',
            border: '1px solid var(--border-hairline)',
            borderRadius: 'var(--radius-md)',
            padding: '0.75rem',
          }}
        >
          <svg
            viewBox={`0 0 ${W} ${H}`}
            width="100%"
            role="img"
            aria-label={`14-day recovery trajectory comparing original baseline against counterfactual from ${originalDay.date}; peak recovery delta ${peakDeltaRecovery.toFixed(1)} points`}
            style={{ display: 'block', height: 'auto' }}
          >
            {/* Horizontal grid lines */}
            {[0, 25, 50, 75, 100].map((tick) => {
              const y = yAt(tick);
              return (
                <g key={tick}>
                  <line
                    x1={PAD_L}
                    y1={y}
                    x2={W - PAD_R}
                    y2={y}
                    stroke="var(--border-hairline)"
                  />
                  <text x="6" y={y + 3} fontSize="9.5" fill="var(--ink-subtle)">
                    {tick}
                  </text>
                </g>
              );
            })}

            {/* Uncertainty band */}
            <polygon points={bandPolygon} fill="var(--signal-teal)" fillOpacity="0.14" />

            {/* Original trajectory */}
            <path
              d={baseLine}
              fill="none"
              stroke="var(--ink-subtle)"
              strokeWidth="2"
              strokeDasharray="5 4"
            />

            {/* Counterfactual trajectory */}
            <path
              d={cfLine}
              fill="none"
              stroke="var(--signal-teal)"
              strokeWidth="2.8"
              strokeLinecap="round"
            />

            {/* X-axis day markers */}
            {baseWindow.map((s, i) =>
              i === 0 || i === 7 || i === baseWindow.length - 1 ? (
                <text
                  key={s.date}
                  x={xAt(i)}
                  y={H - 8}
                  textAnchor={i === 0 ? 'start' : i === baseWindow.length - 1 ? 'end' : 'middle'}
                  fontSize="9.5"
                  fill="var(--ink-subtle)"
                >
                  {i === 0 ? 'Edited day' : `+${i}d`}
                </text>
              ) : null,
            )}
          </svg>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '0.5rem',
              marginTop: '0.45rem',
              fontSize: '0.78rem',
              color: 'var(--ink-muted)',
            }}
          >
            <span>Dashed grey: original trajectory &middot; Solid teal: altered counterfactual + uncertainty band</span>
            <span>Endpoint: {baseWindow[baseWindow.length - 1]?.date}</span>
          </div>
        </div>

        {/* AI Counterfactual Coach */}
        <div
          style={{
            padding: '0.75rem',
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-paper)',
            border: '1px solid var(--border-hairline)',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.5rem',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
            <span style={{ fontWeight: 600, fontSize: '0.88rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
              <IconSparkle size={15} />
              AI Counterfactual Coach
            </span>
            <button
              type="button"
              className="icon-btn"
              style={{ minHeight: '32px', padding: '0 0.65rem', fontSize: '0.78rem' }}
              disabled={aiBusy}
              onClick={() => void handleExplainCurve()}
            >
              Explain 14-day curve
            </button>
          </div>
          <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
            <input
              type="text"
              className="field-input"
              style={{ flex: '1 1 200px' }}
              placeholder='Describe a goal e.g. "realistic desk-day fix" or "recover fast"'
              value={goalInput}
              onChange={(e) => setGoalInput(e.target.value)}
            />
            <button
              type="button"
              className="btn-primary"
              style={{ minHeight: '40px', fontSize: '0.82rem' }}
              disabled={aiBusy || !goalInput.trim()}
              onClick={() => void handleSuggestGoal(goalInput)}
            >
              {aiBusy ? 'Thinking...' : 'Suggest changes'}
            </button>
          </div>
          <div className="vibe-chips">
            {['Realistic low-effort fix', 'Clear sleep debt fast'].map((presetGoal) => (
              <button
                key={presetGoal}
                type="button"
                className="vibe-chip"
                disabled={aiBusy}
                onClick={() => {
                  setGoalInput(presetGoal);
                  void handleSuggestGoal(presetGoal);
                }}
              >
                {presetGoal}
              </button>
            ))}
          </div>
          {aiNote ? (
            <div role="status" style={{ fontSize: '0.84rem', color: 'var(--ink-muted)', lineHeight: 1.48 }}>
              {aiNote}
            </div>
          ) : null}
        </div>

        {/* Per-system 7-day downstream deltas */}
        <div>
          <h2 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: '0.5rem' }}>
            Downstream system deltas (+7d after edit)
          </h2>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
              gap: '0.5rem',
            }}
          >
            {SYSTEM_IDS.map((id) => {
              const d = result.deltas[id];
              return (
                <div
                  key={id}
                  style={{
                    padding: '0.6rem 0.75rem',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--border-hairline)',
                    background: 'var(--bg-paper)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <span style={{ textTransform: 'capitalize', fontWeight: 500, fontSize: '0.88rem' }}>
                    {id}
                  </span>
                  <span className={d >= 0 ? 'delta-pos' : 'delta-neg'}>
                    {d >= 0 ? '+' : ''}
                    {d.toFixed(1)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Right: Habit Edit Controls */}
      <aside className="detail-panel" aria-label="Counterfactual habit editor">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ fontSize: '1.1rem', fontWeight: 700 }}>Rewrite {originalDay.date}</h2>
          <button
            type="button"
            className="icon-btn"
            style={{ minHeight: '40px', fontSize: '0.8rem' }}
            onClick={() => {
              setSleepHours(8.4);
              setCaffeineHour(11.0);
              setSittingHours(5.0);
              setActiveMinutes(40);
              setActivityType('mobility');
              setWaterLiters(2.8);
              setStress(3);
            }}
          >
            Ideal recovery preset
          </button>
        </div>

        <label className="field-label">
          <span className="field-header">
            <span>Sleep duration</span>
            <span className="numeral">
              {sleepHours.toFixed(1)} h (was {originalDay.sleep.durationHours} h)
            </span>
          </span>
          <input
            type="range"
            min={4}
            max={10.5}
            step={0.1}
            value={sleepHours}
            onChange={(e) => setSleepHours(Number(e.target.value))}
          />
        </label>

        <label className="field-label">
          <span className="field-header">
            <span>Last caffeine hour</span>
            <span className="numeral">
              {Math.floor(caffeineHour)}:00 (was {Math.floor(originalDay.nutrition.lastCaffeineHour)}:00)
            </span>
          </span>
          <input
            type="range"
            min={8}
            max={21}
            step={0.5}
            value={caffeineHour}
            onChange={(e) => setCaffeineHour(Number(e.target.value))}
          />
        </label>

        <label className="field-label">
          <span className="field-header">
            <span>Sitting hours</span>
            <span className="numeral">
              {sittingHours.toFixed(1)} h (was {originalDay.movement.sittingHours} h)
            </span>
          </span>
          <input
            type="range"
            min={2}
            max={14}
            step={0.5}
            value={sittingHours}
            onChange={(e) => setSittingHours(Number(e.target.value))}
          />
        </label>

        <label className="field-label">
          <span className="field-header">
            <span>Activity type &amp; minutes</span>
            <span className="numeral">{activeMinutes} m</span>
          </span>
          <select
            className="field-select"
            value={activityType}
            onChange={(e) => setActivityType(e.target.value as ActivityType)}
          >
            <option value="mobility">Mobility</option>
            <option value="cardio">Cardio</option>
            <option value="strength">Strength</option>
            <option value="rest">Rest</option>
          </select>
          <input
            type="range"
            aria-label="Counterfactual active minutes"
            min={0}
            max={90}
            step={5}
            value={activeMinutes}
            onChange={(e) => setActiveMinutes(Number(e.target.value))}
          />
        </label>

        <label className="field-label">
          <span className="field-header">
            <span>Water intake</span>
            <span className="numeral">{waterLiters.toFixed(1)} L</span>
          </span>
          <input
            type="range"
            min={0.8}
            max={4.0}
            step={0.1}
            value={waterLiters}
            onChange={(e) => setWaterLiters(Number(e.target.value))}
          />
        </label>

        <label className="field-label">
          <span className="field-header">
            <span>Perceived stress</span>
            <span className="numeral">{stress}/10</span>
          </span>
          <input
            type="range"
            min={1}
            max={10}
            step={1}
            value={stress}
            onChange={(e) => setStress(Number(e.target.value))}
          />
        </label>
      </aside>
    </div>
  );
}
