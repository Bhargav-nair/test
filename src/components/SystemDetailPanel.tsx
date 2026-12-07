import type { ScoreBand, SystemId, TwinDaySnapshot } from '../engine/types';
import { useTwinStore } from '../store/useTwinStore';
import { downloadTwinCardPng } from '../utils/twinCard';
import { IconDownload, IconLog, IconSparkle, IconTrace } from './Icons';

interface SystemDetailPanelProps {
  snapshot: TwinDaySnapshot;
  selectedSystem: SystemId;
  onJumpToWhy: () => void;
  onJumpToToday: () => void;
}

function bandAccentColor(band: ScoreBand): string {
  switch (band) {
    case 'thriving':
      return 'var(--signal-teal)';
    case 'steady':
      return 'var(--border-strong)';
    case 'strained':
      return 'var(--signal-amber)';
    case 'overloaded':
      return 'var(--signal-red)';
  }
}

function formatMechanism(text: string): string {
  return text.replace(/\s*->\s*/g, ' → ');
}

function formatDayOffset(offset: number): string {
  if (offset === 0) return 'Today';
  return `${Math.abs(offset)}d ago`;
}

export function SystemDetailPanel({
  snapshot,
  selectedSystem,
  viewMode,
  onJumpToWhy,
  onJumpToToday,
}: SystemDetailPanelProps & { viewMode: 'inside' | 'outside' }) {
  const sys = snapshot.systems[selectedSystem];
  const { external } = snapshot;
  const theme = useTwinStore((s) => s.preferences.theme);
  const openCopilot = useTwinStore((s) => s.openCopilot);

  return (
    <aside className="detail-panel mobile-sheet" aria-label={`${sys.name} explanation panel`}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem' }}>
        <div>
          <h2 style={{ fontSize: '1.25rem', fontWeight: 700 }}>{sys.name} System</h2>
          <div style={{ fontSize: '0.82rem', color: 'var(--ink-subtle)', marginTop: '0.15rem' }}>
            {Math.round(sys.confidence * 100)}% confidence, {sys.trend} trend
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '0.25rem' }}>
          <div className="numeral" style={{ fontSize: '2rem', fontWeight: 700, lineHeight: 0.95 }}>
            {Math.round(sys.score)}
          </div>
          <span className={`band-badge band-${sys.band}`}>{sys.band}</span>
        </div>
      </div>

      {/* Why & Leverage — Clean left-accented callout instead of nested card box */}
      <div className="detail-section-block">
        <div
          className="insight-callout"
          style={{ borderLeftColor: bandAccentColor(sys.band) }}
        >
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.82rem', color: 'var(--ink-subtle)', marginBottom: '0.15rem' }}>
              Why this score
            </div>
            <p style={{ fontSize: '0.91rem', lineHeight: 1.5 }}>{sys.reason}</p>
          </div>
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.82rem', color: 'var(--ink-subtle)', marginBottom: '0.15rem' }}>
              What helps most
            </div>
            <p style={{ fontSize: '0.88rem', color: 'var(--ink-muted)', lineHeight: 1.45 }}>
              {sys.whatChangesIt}
            </p>
          </div>
        </div>
      </div>

      {/* Top Contributing Drivers */}
      <div className="detail-section-block">
        <h3 style={{ fontSize: '0.92rem', fontWeight: 600 }}>
          Primary drivers
        </h3>
        <div>
          {sys.topDrivers.length === 0 ? (
            <p style={{ fontSize: '0.86rem', color: 'var(--ink-subtle)' }}>
              Inputs sit near neutral baseline today.
            </p>
          ) : (
            sys.topDrivers.map((d) => (
              <div key={d.id} className="driver-row">
                <div>
                  <div style={{ fontWeight: 600, fontSize: '0.87rem' }}>
                    {d.habitLabel}{' '}
                    <span style={{ fontWeight: 400, fontSize: '0.75rem', color: 'var(--ink-subtle)' }}>
                      ({formatDayOffset(d.dayOffset)})
                    </span>
                  </div>
                  <div style={{ fontSize: '0.79rem', color: 'var(--ink-muted)' }}>
                    {formatMechanism(d.mechanism)}
                  </div>
                </div>
                <div className={d.delta >= 0 ? 'delta-pos' : 'delta-neg'}>
                  {d.delta >= 0 ? '+' : ''}
                  {d.delta.toFixed(1)}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Compact External Summary (only in Inside mode so Outside mode doesn't duplicate it) */}
      {viewMode === 'inside' ? (
        <div className="detail-section-block">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 style={{ fontSize: '0.92rem', fontWeight: 600 }}>Outer appearance proxies</h3>
            <span className="vital-source">Estimated</span>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
              gap: '0.5rem',
              paddingTop: '0.25rem',
            }}
          >
            <div>
              <div style={{ color: 'var(--ink-subtle)', fontSize: '0.72rem' }}>Posture</div>
              <div className="numeral" style={{ fontWeight: 700, fontSize: '0.98rem' }}>
                {Math.round(external.postureScore)}
              </div>
            </div>
            <div>
              <div style={{ color: 'var(--ink-subtle)', fontSize: '0.72rem' }}>Fullness</div>
              <div className="numeral" style={{ fontWeight: 700, fontSize: '0.98rem' }}>
                {Math.round(external.muscleFullness)}
              </div>
            </div>
            <div>
              <div style={{ color: 'var(--ink-subtle)', fontSize: '0.72rem' }}>Freshness</div>
              <div className="numeral" style={{ fontWeight: 700, fontSize: '0.98rem' }}>
                {Math.round(external.freshnessProxy)}
              </div>
            </div>
            <div>
              <div style={{ color: 'var(--ink-subtle)', fontSize: '0.72rem' }}>Mass</div>
              <div className="numeral" style={{ fontWeight: 700, fontSize: '0.98rem' }}>
                {external.weightTrendKg >= 0 ? '+' : ''}
                {external.weightTrendKg.toFixed(1)} kg
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Actions */}
      <div
        className="detail-section-block"
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: '0.5rem', paddingTop: '0.85rem' }}
      >
        <button type="button" className="btn-primary" onClick={onJumpToToday}>
          <IconLog size={15} />
          Log or adjust today
        </button>
        <button type="button" className="icon-btn" onClick={onJumpToWhy}>
          <IconTrace size={15} />
          Trace causal chain
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() =>
            openCopilot({
              mode: 'chat',
              prompt:
                viewMode === 'outside'
                  ? `Explain my external proxies (posture ${Math.round(external.postureScore)}, fullness ${Math.round(external.muscleFullness)}, freshness ${Math.round(external.freshnessProxy)}) on ${snapshot.date} in detail.`
                  : `Explain my ${sys.name} system score (${Math.round(sys.score)}/100, ${sys.band}) on ${snapshot.date} and what helps most.`,
            })
          }
        >
          <IconSparkle size={15} />
          Ask AI to explain
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() => downloadTwinCardPng(snapshot, theme)}
        >
          <IconDownload size={15} />
          Export card
        </button>
      </div>
    </aside>
  );
}
