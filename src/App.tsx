import { lazy, Suspense, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GuidedTour } from './components/GuidedTour';
import {
  IconBody,
  IconLog,
  IconMoon,
  IconPatterns,
  IconSettings,
  IconSun,
  IconTrace,
  IconWhatIf,
} from './components/Icons';
import { LandingExperience } from './components/LandingExperience';
import { TwinCopilot } from './components/TwinCopilot';
import { TwinScreen } from './screens/TwinScreen';
import { useTwinStore, type ScreenId } from './store/useTwinStore';

const TodayScreen = lazy(() =>
  import('./screens/TodayScreen').then((m) => ({ default: m.TodayScreen })),
);
const WhyScreen = lazy(() =>
  import('./screens/WhyScreen').then((m) => ({ default: m.WhyScreen })),
);
const WhatIfScreen = lazy(() =>
  import('./screens/WhatIfScreen').then((m) => ({ default: m.WhatIfScreen })),
);
const PatternsScreen = lazy(() =>
  import('./screens/PatternsScreen').then((m) => ({ default: m.PatternsScreen })),
);
const SettingsScreen = lazy(() =>
  import('./screens/SettingsScreen').then((m) => ({ default: m.SettingsScreen })),
);

const NAV_ITEMS: { id: ScreenId; label: string; Icon: typeof IconBody }[] = [
  { id: 'twin', label: 'Twin', Icon: IconBody },
  { id: 'today', label: 'Today', Icon: IconLog },
  { id: 'why', label: 'Why', Icon: IconTrace },
  { id: 'whatif', label: 'What-if', Icon: IconWhatIf },
  { id: 'patterns', label: 'Patterns', Icon: IconPatterns },
  { id: 'settings', label: 'Settings', Icon: IconSettings },
];

function ScreenSkeleton() {
  return (
    <div className="panel-section" aria-busy="true" aria-label="Loading view">
      <div style={{ height: '1.4rem', width: '40%', background: 'var(--bg-elevated)', borderRadius: '4px' }} />
      <div style={{ height: '8rem', width: '100%', background: 'var(--bg-elevated)', borderRadius: '8px' }} />
    </div>
  );
}

export function App() {
  const init = useTwinStore((s) => s.init);
  const initialized = useTwinStore((s) => s.initialized);
  const loading = useTwinStore((s) => s.loading);
  const error = useTwinStore((s) => s.error);
  const clearError = useTwinStore((s) => s.clearError);
  const activeScreen = useTwinStore((s) => s.activeScreen);
  const setScreen = useTwinStore((s) => s.setScreen);
  const theme = useTwinStore((s) => s.preferences.theme);
  const setTheme = useTwinStore((s) => s.setTheme);
  const demoMode = useTwinStore((s) => s.preferences.demoMode);
  const statusAnnouncement = useTwinStore((s) => s.statusAnnouncement);
  const startTour = useTwinStore((s) => s.startTour);
  const reopenOnboarding = useTwinStore((s) => s.reopenOnboarding);
  const tourActive = useTwinStore((s) => s.tourActive);
  const [route, setRoute] = useState<'/' | '/app'>(
    window.location.pathname === '/app' ? '/app' : '/',
  );

  useEffect(() => {
    const syncRoute = () => setRoute(window.location.pathname === '/app' ? '/app' : '/');
    window.addEventListener('popstate', syncRoute);
    return () => window.removeEventListener('popstate', syncRoute);
  }, []);

  useEffect(() => {
    if (!initialized) {
      void init();
    }
  }, [initialized, init]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  if (route === '/') {
    return (
      <ErrorBoundary>
        <LandingExperience onEnter={() => setRoute('/app')} />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <div className="app-shell">
        <header className="app-header">
          <div className="header-inner">
            <div className="brand-lockup">
              <div className="brand-mark" aria-hidden="true">
                <IconBody size={18} />
              </div>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <span className="brand-title">Bodyverse</span>
                  {demoMode ? <span className="estimate-tag">30d Demo</span> : null}
                </div>
                <div className="brand-sub">Human Digital Twin</div>
              </div>
            </div>

            <nav className="nav-tabs" aria-label="Primary views">
              {NAV_ITEMS.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  className="nav-tab"
                  aria-current={activeScreen === id ? 'page' : undefined}
                  onClick={() => setScreen(id)}
                >
                  <Icon size={16} />
                  <span>{label}</span>
                </button>
              ))}
            </nav>

            <div className="header-actions">
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  window.history.pushState({}, '', '/');
                  setRoute('/');
                  reopenOnboarding();
                }}
              >
                Intro
              </button>
              {!tourActive ? (
                <button
                  type="button"
                  className="icon-btn"
                  onClick={startTour}
                >
                  90s Tour
                </button>
              ) : null}
              <button
                type="button"
                className="icon-btn"
                aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} plate theme`}
                onClick={() => void setTheme(theme === 'light' ? 'dark' : 'light')}
              >
                {theme === 'light' ? <IconMoon size={16} /> : <IconSun size={16} />}
                <span className="sr-only">Toggle theme</span>
              </button>
            </div>
          </div>
        </header>

        <main className="app-main">
          <div className="sr-only" aria-live="polite">
            {statusAnnouncement}
          </div>

          <GuidedTour />

          {error ? (
            <div
              role="alert"
              style={{
                marginBottom: '1rem',
                padding: '0.75rem 1rem',
                borderRadius: 'var(--radius-md)',
                background: 'var(--signal-amber-soft)',
                color: 'var(--signal-amber-ink)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '0.75rem',
              }}
            >
              <span>{error}</span>
              <button type="button" className="icon-btn" onClick={clearError}>
                Dismiss
              </button>
            </div>
          ) : null}

          {loading ? (
            <ScreenSkeleton />
          ) : activeScreen === 'twin' ? (
            <TwinScreen />
          ) : (
            <Suspense fallback={<ScreenSkeleton />}>
              {activeScreen === 'today' ? (
                <TodayScreen />
              ) : activeScreen === 'why' ? (
                <WhyScreen />
              ) : activeScreen === 'whatif' ? (
                <WhatIfScreen />
              ) : activeScreen === 'patterns' ? (
                <PatternsScreen />
              ) : (
                <SettingsScreen />
              )}
            </Suspense>
          )}

          <footer className="disclaimer-note">
            <strong>Non-medical simulation:</strong> Bodyverse outputs are mathematical estimates
            derived from your logged habits and documented time constants. They are not clinical
            measurements, medical advice, or a diagnostic tool.
            {' '}3D anatomy adapted from BodyParts3D (DBCLS, CC BY 4.0), HuBMAP (CC BY 4.0), and
            MakeHuman (CC0) via open-anatomy-3d (CC BY 4.0).
          </footer>
        </main>
        <TwinCopilot />
      </div>
    </ErrorBoundary>
  );
}
export default App;
