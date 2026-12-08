import { WorkspaceLayout } from '../components/WorkspaceLayout';

interface MatchesPageProps {
  onNavigate: (path: string) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

export function MatchesPage({
  onNavigate,
  theme,
  onToggleTheme,
}: MatchesPageProps) {
  return (
    <WorkspaceLayout
      currentPath="/matches"
      onNavigate={onNavigate}
      theme={theme}
      onToggleTheme={onToggleTheme}
      hideHeaderControls
      footerText="Gktrades · No Matches signals are available yet."
    >
      <section className="pendingCard">
        <span className="pendingBadge">PENDING RELEASE</span>
        <h1>Matches is coming soon.</h1>
        <p>This tool is still being prepared. It isn’t available yet.</p>
        <p>
          We’ll release Matches here when it’s ready. In the meantime, you can use
          the available analysis tools for free.
        </p>
        <a
          href="/over"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('/over');
          }}
        >
          Explore free tools
        </a>
      </section>
    </WorkspaceLayout>
  );
}
