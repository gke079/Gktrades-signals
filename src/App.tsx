import { useCallback, useEffect, useState } from 'react';
import { CandleToolPage } from './pages/CandleToolPage';
import { EvenOddPage } from './pages/EvenOddPage';
import { HomePage } from './pages/HomePage';
import { MatchesPage } from './pages/MatchesPage';
import { OnlyUpPage } from './pages/OnlyUpPage';
import { OverBandsPage } from './pages/OverBandsPage';
import { RankedOverPage } from './pages/RankedOverPage';

const ROUTE_TITLES: Record<string, string> = {
  '/': 'Welcome to gktrades.site · Free Analysis',
  '/ranked-over': 'Gktrades Over | Premium Setups',
  '/over': 'Gktrades Over | Premium Setups',
  '/even-odd': 'Gktrades · Even / Odd',
  '/reversal': 'Gktrades Over | Premium Setups',
  '/only-up': 'Gktrades · Only Up (1m MACD)',
  '/only': 'Gktrades · Only Ups / Only Downs',
  '/rise-fall': 'Gktrades · Rise / Fall',
  '/high-low': 'Gktrades · High / Low Tick',
  '/reset': 'Gktrades · Reset Call / Put',
  '/matches': 'Gktrades · Matches Coming Soon',
};

function normalizePath(pathname: string): string {
  const clean = pathname.replace(/\/+$/, '') || '/';
  return clean in ROUTE_TITLES ? clean : '/';
}

export default function App() {
  const [path, setPath] = useState<string>(() =>
    normalizePath(window.location.pathname)
  );
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      const saved = localStorage.getItem('noorfx-appearance');
      return saved === 'light' || saved === 'dark' ? saved : 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    try {
      localStorage.setItem('noorfx-appearance', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    document.title = ROUTE_TITLES[path] ?? ROUTE_TITLES['/'];
  }, [path]);

  useEffect(() => {
    const onPopState = () => {
      setPath(normalizePath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((nextPath: string) => {
    const normalized = normalizePath(nextPath);
    if (normalized !== window.location.pathname) {
      window.history.pushState({}, '', normalized);
    }
    setPath(normalized);
    window.scrollTo(0, 0);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  switch (path) {
    case '/ranked-over':
      return (
        <RankedOverPage
          onNavigate={navigate}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
      );
    case '/over':
      return (
        <OverBandsPage
          tool="over"
          onNavigate={navigate}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
      );
    case '/even-odd':
      return (
        <EvenOddPage
          onNavigate={navigate}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
      );
    case '/reversal':
      return (
        <OverBandsPage
          tool="reversal"
          onNavigate={navigate}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
      );
    case '/only-up':
      return (
        <OnlyUpPage
          onNavigate={navigate}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
      );
    case '/only':
      return (
        <CandleToolPage
          tool="only"
          onNavigate={navigate}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
      );
    case '/rise-fall':
      return (
        <CandleToolPage
          tool="rise-fall"
          onNavigate={navigate}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
      );
    case '/high-low':
      return (
        <CandleToolPage
          tool="high-low"
          onNavigate={navigate}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
      );
    case '/reset':
      return (
        <CandleToolPage
          tool="reset"
          onNavigate={navigate}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
      );
    case '/matches':
      return (
        <MatchesPage
          onNavigate={navigate}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
      );
    case '/':
    default:
      return (
        <HomePage
          onNavigate={navigate}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
      );
  }
}
