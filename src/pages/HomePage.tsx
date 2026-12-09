import { AppearanceToggle } from '../components/AppearanceToggle';

interface HomePageProps {
  onNavigate: (path: string) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

export function HomePage({ onNavigate, theme, onToggleTheme }: HomePageProps) {
  return (
    <div className="welcomeShell">
      <header>
        <a
          className="welcomeBrand"
          href="/"
          aria-label="gktrades.site home"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('/');
          }}
        >
          <span className="welcomeMark" aria-hidden="true">
            G
          </span>
          <span>
            Gk<span>trades</span>
          </span>
        </a>
        <AppearanceToggle theme={theme} onToggle={onToggleTheme} />
      </header>

      <aside className="freeAccessBanner" aria-label="Free tool access">
        <strong>FREE ANALYSIS</strong>
        <span className="freeAccessHint">
          Open the free tools instantly. No Telegram verification required.
        </span>
      </aside>

      <main>
        <section className="welcomeHero">
          <div className="adStamp">
            <strong>FREE</strong>
            <span>ANALYSIS TOOLS</span>
          </div>
          <div className="welcomeEyebrow">YOUR NEXT SETUP STARTS HERE</div>
          <p className="welcomeLine">Welcome to gktrades.site</p>
          <h1>
            YOUR MARKET.
            <br />
            YOUR NEXT MOVE.
            <br />
            <span>FREE ANALYSIS.</span>
          </h1>
          <p className="welcomeDescription">
            Stop jumping between screens. Scan the markets, follow your setup and
            watch for your entry with gktrades.site.
          </p>
          <div className="welcomeActions">
            <a
              className="primaryBtn"
              href="/over"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/over');
              }}
            >
              Open Free Analysis
            </a>
            <button
              type="button"
              className="secondaryBtn"
              disabled
              aria-disabled="true"
            >
              Join Our WhatsApp Group
            </button>
            <button
              type="button"
              className="secondaryBtn"
              disabled
              aria-disabled="true"
            >
              Join Our Telegram
            </button>
          </div>

          <div className="adBenefits">
            <div>
              <b>SCAN.</b>
              <span>Explore free analysis</span>
            </div>
            <div>
              <b>PREPARE.</b>
              <span>Set your bot</span>
            </div>
            <div>
              <b>FOLLOW.</b>
              <span>Watch for the entry alert</span>
            </div>
          </div>
        </section>
      </main>

      <div className="adRibbon" aria-label="Available free tools">
        <span>OVER / UNDER</span>
        <i />
        <span>EVEN / ODD</span>
        <i />
        <span>REVERSAL ENTRIES</span>
        <i />
        <span>ONLY UP</span>
        <i />
        <span>ONLY UPS / DOWNS</span>
        <i />
        <span>RISE / FALL</span>
        <i />
        <span>HIGH / LOW TICK</span>
        <i />
        <span>RESET CALL / PUT</span>
      </div>

      <footer>
        <p>gktrades.site · Your market analysis workspace.</p>
        <p>Independent of Deriv. Signals do not guarantee outcomes.</p>
      </footer>
    </div>
  );
}
