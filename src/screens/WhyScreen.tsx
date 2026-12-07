import { useMemo, useState } from 'react';
import {
  askTwin,
  buildTemplateWeeklyNarrative,
  generateWeeklyNarrativeWithAi,
} from '../ai/provider';
import { useSpeechInput } from '../ai/useSpeechInput';
import { IconMic, IconSparkle } from '../components/Icons';
import type { SystemId } from '../engine/types';
import { useTwinStore } from '../store/useTwinStore';

export function WhyScreen() {
  const logs = useTwinStore((s) => s.logs);
  const timeline = useTwinStore((s) => s.timeline);
  const aiStatus = useTwinStore((s) => s.aiStatus);
  const setSelectedSystem = useTwinStore((s) => s.setSelectedSystem);
  const openCopilot = useTwinStore((s) => s.openCopilot);

  const loggedSnapshots = useMemo(() => timeline.slice(0, logs.length), [timeline, logs.length]);
  // Default to lowest-recovery day in history to showcase multi-day trace dramatically
  const lowestIdx = useMemo(() => {
    if (loggedSnapshots.length === 0) return 0;
    let minI = 0;
    for (let i = 1; i < loggedSnapshots.length; i++) {
      if (loggedSnapshots[i]!.vitals.recovery < loggedSnapshots[minI]!.vitals.recovery) {
        minI = i;
      }
    }
    return minI;
  }, [loggedSnapshots]);

  const [dayIdx, setDayIdx] = useState<number>(lowestIdx);
  const [filterSystem, setFilterSystem] = useState<SystemId | 'all'>('all');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [aiWeekly, setAiWeekly] = useState<string | null>(null);
  const [generatingWeekly, setGeneratingWeekly] = useState(false);

  const speech = useSpeechInput((transcript) => {
    setQuestion(transcript);
  });

  const safeIdx = Math.min(Math.max(0, dayIdx), Math.max(0, loggedSnapshots.length - 1));
  const snap = loggedSnapshots[safeIdx];
  const weeklyNarrative = useMemo(
    () => buildTemplateWeeklyNarrative(loggedSnapshots),
    [loggedSnapshots],
  );

  if (!snap) {
    return (
      <section className="panel-section">
        <h1>No causal trace available yet</h1>
        <p style={{ color: 'var(--ink-muted)' }}>
          Log at least one day or load the demo persona to inspect multi-day habit contributions.
        </p>
      </section>
    );
  }

  const filteredContribs = snap.contributions
    .filter((c) => (filterSystem === 'all' ? true : c.systemId === filterSystem))
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

  const sameDay = filteredContribs.filter((c) => c.dayOffset === 0);
  const lag1Day = filteredContribs.filter((c) => c.dayOffset === -1);
  const lag2Day = filteredContribs.filter((c) => c.dayOffset <= -2);

  const topThreeSummary = filteredContribs
    .slice(0, 3)
    .map(
      (c) =>
        `${c.habitLabel} → ${c.systemId} (${c.delta >= 0 ? '+' : ''}${c.delta.toFixed(1)})`,
    )
    .join(', ');

  const handleAsk = async (overrideQ?: string) => {
    const query = (overrideQ ?? question).trim();
    if (!query || !snap) return;
    if (speech.listening) speech.stopListening();
    if (overrideQ) setQuestion(overrideQ);
    setAsking(true);
    setAnswer('');
    try {
      const res = await askTwin(
        query,
        {
          latest: snap,
          recentDays: loggedSnapshots.slice(Math.max(0, safeIdx - 6), safeIdx + 1),
        },
        aiStatus,
        (partial) => setAnswer(partial),
      );
      setAnswer(res.text);
    } finally {
      setAsking(false);
    }
  };

  const handleAiWeeklyNarrative = async () => {
    setGeneratingWeekly(true);
    setAiWeekly('');
    try {
      const res = await generateWeeklyNarrativeWithAi(
        loggedSnapshots,
        aiStatus,
        (partial) => setAiWeekly(partial),
      );
      setAiWeekly(res.text);
    } finally {
      setGeneratingWeekly(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <section className="panel-section">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div>
            <h1 style={{ fontSize: '1.35rem', fontWeight: 700 }}>Why did the twin move?</h1>
            <p style={{ color: 'var(--ink-muted)', fontSize: '0.9rem' }}>
              Trace any day&apos;s physiological state back through same-day and multi-day lagged habits.
            </p>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setDayIdx(lowestIdx)}
            >
              Lowest recovery day ({loggedSnapshots[lowestIdx]?.date})
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setDayIdx(Math.max(0, loggedSnapshots.length - 1))}
            >
              Latest day ({loggedSnapshots[loggedSnapshots.length - 1]?.date})
            </button>
          </div>
        </div>

        <div className="field-grid">
          <label className="field-label">
            <span className="field-header">
              <span>Inspect date</span>
              <span className="numeral">
                {snap.date} (Day {safeIdx + 1} of {loggedSnapshots.length})
              </span>
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(0, loggedSnapshots.length - 1)}
              step={1}
              value={safeIdx}
              onChange={(e) => setDayIdx(Number(e.target.value))}
            />
          </label>

          <label className="field-label">
            <span>Filter by system</span>
            <select
              className="field-select"
              value={filterSystem}
              onChange={(e) => {
                const val = e.target.value as SystemId | 'all';
                setFilterSystem(val);
                if (val !== 'all') setSelectedSystem(val);
              }}
            >
              <option value="all">All 6 physiological systems</option>
              <option value="nervous">Nervous</option>
              <option value="cardiovascular">Cardiovascular</option>
              <option value="muscular">Muscular</option>
              <option value="respiratory">Respiratory</option>
              <option value="digestive">Digestive</option>
              <option value="skeletal">Skeletal</option>
            </select>
          </label>
        </div>

        <div
          style={{
            padding: '0.875rem',
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-paper)',
            border: '1px solid var(--border-hairline)',
          }}
        >
          <div style={{ fontWeight: 600, marginBottom: '0.25rem' }}>
            {snap.date}: Recovery {Math.round(snap.vitals.recovery)}/100 &middot; Sleep debt{' '}
            {snap.vitals.sleepDebtHours.toFixed(1)} h &middot; HRV est.{' '}
            {Math.round(snap.vitals.hrvEst)} ms
          </div>
          <p style={{ fontSize: '0.92rem', color: 'var(--ink-muted)' }}>
            Primary drivers:{' '}
            {topThreeSummary || 'inputs stayed close to baseline with minimal net shift.'}
          </p>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem', flexWrap: 'wrap', marginTop: '0.45rem' }}>
            <p style={{ fontSize: '0.84rem', color: 'var(--ink-subtle)', flex: '1 1 280px' }}>
              <strong>Weekly summary:</strong> {aiWeekly || weeklyNarrative}
            </p>
            <button
              type="button"
              className="icon-btn"
              style={{ minHeight: '32px', padding: '0 0.65rem', fontSize: '0.78rem' }}
              disabled={generatingWeekly}
              onClick={() => void handleAiWeeklyNarrative()}
            >
              <IconSparkle size={14} />
              {generatingWeekly ? 'Analyzing...' : 'AI Weekly Narrative'}
            </button>
          </div>
        </div>

        {/* Ask Your Twin (Engine-Grounded Q&A) */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <label className="field-label" style={{ gap: '0.3rem' }}>
            <span className="field-header">
              <span>Ask your twin (grounded in engine state)</span>
              <span className="estimate-tag">
                {aiStatus.activeAdapter === 'gemini'
                  ? `Gemini (${aiStatus.geminiModel})`
                  : aiStatus.activeAdapter === 'ollama'
                    ? `Ollama (${aiStatus.ollamaModel})`
                    : 'Template explainer'}
              </span>
            </span>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`icon-btn ${speech.listening ? 'is-recording' : ''}`}
                style={{ minWidth: '40px', padding: '0 0.6rem' }}
                aria-label={speech.listening ? 'Stop voice question' : 'Speak question'}
                onClick={speech.toggleListening}
              >
                <IconMic size={16} />
              </button>
              <input
                type="text"
                className="field-input"
                style={{ flex: '1 1 220px' }}
                placeholder='Ask e.g. "Why did HRV drop?" or "What affects posture?"'
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
              />
              <button
                type="button"
                className="btn-primary"
                disabled={asking || !question.trim()}
                onClick={() => void handleAsk()}
              >
                {asking ? 'Answering...' : 'Ask twin'}
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => openCopilot({ mode: 'chat', prompt: question.trim() || undefined })}
              >
                <IconSparkle size={14} />
                Open Copilot
              </button>
            </div>
          </label>
          <div className="vibe-chips">
            {['Why did HRV drop?', "What's driving sleep debt?", 'Explain Day -1 carryover'].map((chip) => (
              <button
                key={chip}
                type="button"
                className="vibe-chip"
                disabled={asking}
                onClick={() => void handleAsk(chip)}
              >
                {chip}
              </button>
            ))}
          </div>
          {answer ? (
            <div
              role="status"
              style={{
                padding: '0.65rem 0.875rem',
                borderRadius: 'var(--radius-md)',
                background: 'var(--bg-elevated)',
                fontSize: '0.88rem',
              }}
            >
              {answer}
            </div>
          ) : null}
        </div>
      </section>

      {/* Multi-day lagged breakdown */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1rem' }}>
        {[
          { title: 'Today (Day 0)', items: sameDay },
          { title: 'Yesterday carryover (Day -1)', items: lag1Day },
          { title: 'Multi-day accumulation (Day -2+)', items: lag2Day },
        ].map((bucket) => (
          <section key={bucket.title} className="panel-section">
            <h2 style={{ fontSize: '1.05rem', fontWeight: 700 }}>{bucket.title}</h2>
            {bucket.items.length === 0 ? (
              <p style={{ fontSize: '0.86rem', color: 'var(--ink-subtle)' }}>
                No dominant carryover signals in this window for the current filter.
              </p>
            ) : (
              <div>
                {bucket.items.map((c) => (
                  <div key={c.id} className="driver-row">
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '0.88rem' }}>
                        {c.habitLabel}{' '}
                        <span className="estimate-tag" style={{ textTransform: 'capitalize' }}>
                          {c.systemId}
                        </span>
                      </div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--ink-muted)' }}>
                        {c.mechanism}
                      </div>
                    </div>
                    <div className={c.delta >= 0 ? 'delta-pos' : 'delta-neg'}>
                      {c.delta >= 0 ? '+' : ''}
                      {c.delta.toFixed(1)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
