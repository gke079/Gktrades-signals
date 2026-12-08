interface AppearanceToggleProps {
  theme: 'dark' | 'light';
  onToggle: () => void;
}

export function AppearanceToggle({ theme, onToggle }: AppearanceToggleProps) {
  const target = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      className="appearanceToggle"
      onClick={onToggle}
      aria-label={`Switch to ${target} mode`}
      title={`Switch to ${target} mode`}
    >
      {target === 'light' ? (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4L19 5" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M20.5 14.3A8.5 8.5 0 0 1 9.7 3.5 8.5 8.5 0 1 0 20.5 14.3Z" />
        </svg>
      )}
      <span>{target === 'light' ? 'Light mode' : 'Dark mode'}</span>
    </button>
  );
}
