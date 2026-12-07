import { useMemo, useState } from 'react';
import { explainPatternsWithAi } from '../ai/provider';
import { IconSparkle } from '../components/Icons';
import { evaluateExperiment, PRESET_EXPERIMENTS } from '../engine/experiments';
import { computeHabitPatterns, type HabitPattern } from '../engine/patterns';
import { useTwinStore } from '../store/useTwinStore';

function ScatterMiniChart({ pattern, large = false }: { pattern: HabitPattern; large?: boolean }) {
  const { points } = pattern;
  if (points.length === 0) return null;

  let minX = points[0]!.x;
  let maxX = points[0]!.x;
  let minY = points[0]!.y;
  let maxY = points[0]!.y;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const spanX = Math.max(1e-3, maxX - minX);
  const spanY = Math.max(1e-3, maxY - minY);

  const W = large ? 380 : 180;
  const H = large ? 150 : 68;
  const PAD = large ? 18 : 8;
  const xPos = (x: number) => PAD + ((x - minX) / spanX) * (W - PAD * 2);
  const yPos = (y: number) => H - PAD - ((y - minY) / spanY) * (H - PAD * 2);

  const color = pattern.r >= 0 ? 'var(--signal-teal)' : 'var(--signal-red)';

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      role="img"
      aria-label={`Scatter plot of ${pattern.xLabel} versus ${pattern.yLabel}, Pearson r equals ${pattern.r.toFixed(2)} across ${pattern.sampleSize} days`}
      style={{
        display: 'block',
        height: 'auto',
        background: 'var(--bg-paper)',
        borderRadius: 'var(--radius-sm)',
        border: '1px solid var(--border-hairline)',
      }}
    >
      <line x1={PAD} y1={H - PAD} x2={W - PAD} y2={H - PAD} stroke="var(--border-strong)" />
      <line x1={PAD} y1={PAD} x2={PAD} y2={H - PAD} stroke="var(--border-strong)" />
      {points.map((p) => (
        <circle
          key={p.date}
          cx={xPos(p.x)}
          cy={yPos(p.y)}
          r={large ? 3.5 : 2.2}
          fill={color}
          fillOpacity="0.78"
        />
      ))}
    </svg>
  );
}

export function PatternsScreen() {
  const logs = useTwinStore((s) => s.logs);
  const timeline = useTwinStore((s) => s.timeline);
  const calibration = useTwinStore((s) => s.calibration);
  const aiStatus = useTwinStore((s) => s.aiStatus);
  const experiments = useTwinStore((s) => s.experiments);
  const addExperiment = useTwinStore((s) => s.addExperiment);
  const removeExperiment = useTwinStore((s) => s.removeExperiment);
  const [selectedPreset, setSelectedPreset] = useState(PRESET_EXPERIMENTS[2]!.id);
  const [aiAdvice, setAiAdvice] = useState<string | null>(null);
  const [recommendedId, setRecommendedId] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);

  const patterns = useMemo(
    () => computeHabitPatterns(logs, timeline.slice(0, logs.length)),
    [logs, timeline],
  );
  const experimentEvals = useMemo(
    () => experiments.map((exp) => evaluateExperiment(exp, logs, timeline)),
    [experiments, logs, timeline],
  );

  if (logs.length === 0) {
    return (
      <section className="panel-section">
        <h1>No patterns yet</h1>
        <p style={{ color: 'var(--ink-muted)' }}>
          Log multiple days or load the 30-day demo persona to compute correlations with sample size and confidence intervals.
        </p>
      </section>
    );
  }

  const lead = patterns[0];
  const rest = patterns.slice(1);

  const handleAnalyzePatterns = async () => {
    setAnalyzing(true);
    setAiAdvice('');
    try {
      const res = await explainPatternsWithAi(patterns, calibration, aiStatus, (partial) =>
        setAiAdvice(partial),
      );
      setAiAdvice(res.text);
      setRecommendedId(res.recommendedPresetId);
      setSelectedPreset(res.recommendedPresetId);
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <section className="panel-section">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div>
            <h1 style={{ fontSize: '1.35rem', fontWeight: 700 }}>Observed Data Patterns</h1>
            <p style={{ color: 'var(--ink-muted)', fontSize: '0.9rem' }}>
              Statistical associations computed directly from your {logs.length} logged day(s).
              Correlation flags co-movement in your records — never proof of causation on its own.
            </p>
          </div>
          <span className="estimate-tag">n = {logs.length} logged days</span>
        </div>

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
              AI Pattern &amp; Experiment Advisor
            </span>
            <button
              type="button"
              className="icon-btn"
              style={{ minHeight: '34px', fontSize: '0.8rem' }}
              disabled={analyzing}
              onClick={() => void handleAnalyzePatterns()}
            >
              {analyzing ? 'Analyzing...' : 'Explain patterns & suggest experiment'}
            </button>
          </div>
          {aiAdvice ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <p style={{ fontSize: '0.86rem', color: 'var(--ink-muted)', lineHeight: 1.5 }}>
                {aiAdvice}
              </p>
              {recommendedId ? (
                <div>
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ minHeight: '36px', fontSize: '0.82rem' }}
                    onClick={() => addExperiment(recommendedId)}
                  >
                    Start recommended experiment
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Featured strongest pattern */}
        {lead ? (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
              gap: '1rem',
              padding: '0.875rem',
              background: 'var(--bg-paper)',
              border: '1px solid var(--border-hairline)',
              borderRadius: 'var(--radius-md)',
              alignItems: 'center',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
              <span className="estimate-tag" style={{ width: 'fit-content' }}>
                Strongest observed association
              </span>
              <h2 style={{ fontSize: '1.15rem', fontWeight: 700 }}>
                {lead.xLabel} vs {lead.yLabel}
              </h2>
              <div className={`numeral ${lead.r >= 0 ? 'delta-pos' : 'delta-neg'}`} style={{ fontSize: '1.6rem' }}>
                r = {lead.r >= 0 ? '+' : ''}
                {lead.r.toFixed(2)}{' '}
                <span style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--ink-subtle)' }}>
                  95% CI [{lead.ciLow.toFixed(2)}, {lead.ciHigh.toFixed(2)}]
                </span>
              </div>
              <p style={{ fontSize: '0.88rem' }}>{lead.summary}</p>
              <p style={{ fontSize: '0.78rem', color: 'var(--ink-subtle)' }}>{lead.disclaimer}</p>
            </div>
            <ScatterMiniChart pattern={lead} large />
          </div>
        ) : null}
      </section>

      {/* Diagnostic Correlation Ledger */}
      <section className="panel-section" aria-label="Correlation ledger">
        <h2 style={{ fontSize: '1.08rem', fontWeight: 700 }}>All tracked habit-to-system pairs</h2>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {rest.map((p) => (
            <article
              key={p.id}
              className="pattern-ledger-row"
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.22rem' }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.6rem', flexWrap: 'wrap' }}>
                  <h3 style={{ fontSize: '0.98rem', fontWeight: 700 }}>
                    {p.xLabel} vs {p.yLabel}
                  </h3>
                  <span className={`numeral ${p.r >= 0 ? 'delta-pos' : 'delta-neg'}`}>
                    r = {p.r >= 0 ? '+' : ''}
                    {p.r.toFixed(2)}
                  </span>
                  <span className="numeral" style={{ fontSize: '0.76rem', color: 'var(--ink-subtle)' }}>
                    CI [{p.ciLow.toFixed(2)}, {p.ciHigh.toFixed(2)}] &middot; n = {p.sampleSize} ({p.confidenceLabel})
                  </span>
                </div>
                <p style={{ fontSize: '0.86rem', color: 'var(--ink-muted)' }}>{p.summary}</p>
              </div>
              <ScatterMiniChart pattern={p} />
            </article>
          ))}
        </div>
      </section>

      {/* Self-Experiments */}
      <section className="panel-section" aria-label="Self-experiments tracker">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div>
            <h2 style={{ fontSize: '1.15rem', fontWeight: 700 }}>Self-Experiments (N-of-1)</h2>
            <p style={{ fontSize: '0.86rem', color: 'var(--ink-muted)' }}>
              Track adherence to a specific habit shift over 7 days and observe honest signal strength.
            </p>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <select
              className="field-select"
              style={{ width: 'auto' }}
              aria-label="Choose habit experiment"
              value={selectedPreset}
              onChange={(e) => setSelectedPreset(e.target.value)}
            >
              {PRESET_EXPERIMENTS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} ({p.durationDays}d)
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn-primary"
              onClick={() => addExperiment(selectedPreset)}
            >
              Start experiment
            </button>
          </div>
        </div>

        {experimentEvals.length === 0 ? (
          <p style={{ fontSize: '0.86rem', color: 'var(--ink-subtle)' }}>
            No active experiments. Choose one above to measure adherence against your recovery baseline.
          </p>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '0.75rem' }}>
            {experimentEvals.map((ev) => (
              <div
                key={ev.experiment.id}
                style={{
                  padding: '0.75rem',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--bg-paper)',
                  border: '1px solid var(--border-hairline)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.35rem',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                  <div style={{ fontWeight: 700, fontSize: '0.94rem' }}>{ev.experiment.title}</div>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ minHeight: '44px', padding: '0 0.75rem', fontSize: '0.8rem' }}
                    onClick={() => removeExperiment(ev.experiment.id)}
                  >
                    Remove
                  </button>
                </div>
                <div className="numeral" style={{ fontSize: '0.84rem' }}>
                  Adherence: <strong>{ev.daysAdherent}/{ev.daysTracked} days</strong> ({Math.round(ev.adherenceRate * 100)}%)
                  {ev.effectDelta !== null ? (
                    <span className={ev.effectDelta >= 0 ? 'delta-pos' : 'delta-neg'} style={{ marginLeft: '0.5rem' }}>
                      {ev.effectDelta >= 0 ? '+' : ''}
                      {ev.effectDelta.toFixed(1)} recovery
                    </span>
                  ) : null}
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--ink-subtle)' }}>
                  Started {ev.experiment.startDate} &middot; {ev.confidenceNote}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
