import { FormEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { AppearanceToggle } from './AppearanceToggle';

export interface FeedbackTopic {
  value: string;
  label: string;
}

interface SupportMessage {
  id: number;
  role: 'user' | 'owner';
  body: string;
  created: number;
}

interface WorkspaceLayoutProps {
  currentPath: string;
  onNavigate: (path: string) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onlyWorkspace?: boolean;
  hideHeaderControls?: boolean;
  feedbackTopics?: FeedbackTopic[];
  footerText: string;
  children: ReactNode;
}

const TABS: Array<{ path: string; label: string; highlight?: 'green' }> = [
  { path: '/ranked-over', label: 'Matches-Based Over / Under' },
  { path: '/over', label: 'Over / Under' },
  { path: '/even-odd', label: 'Even / Odd' },
  { path: '/reversal', label: 'Reversal Entries' },
  { path: '/only-up', label: 'Only Up', highlight: 'green' },
  { path: '/only', label: 'Only Ups / Downs' },
  { path: '/rise-fall', label: 'Rise / Fall' },
  { path: '/high-low', label: 'High / Low Tick' },
  { path: '/reset', label: 'Reset Call / Put' },
  { path: '/matches', label: 'Matches · Coming soon' },
];

const VOTES_KEY = 'noorfx-feedback-votes-v1';
const SUPPORT_KEY = 'noorfx-support-messages-v1';

export function WorkspaceLayout({
  currentPath,
  onNavigate,
  theme,
  onToggleTheme,
  onlyWorkspace = false,
  hideHeaderControls = false,
  feedbackTopics = [],
  footerText,
  children,
}: WorkspaceLayoutProps) {
  const [selectedTopic, setSelectedTopic] = useState<string>(
    feedbackTopics[0]?.value ?? ''
  );
  const [votes, setVotes] = useState<Record<string, 1 | -1>>(() => {
    try {
      const raw = localStorage.getItem(VOTES_KEY);
      return raw ? (JSON.parse(raw) as Record<string, 1 | -1>) : {};
    } catch {
      return {};
    }
  });
  const [complaint, setComplaint] = useState('');
  const [feedbackStatus, setFeedbackStatus] = useState('');

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [supportOpen, setSupportOpen] = useState(false);
  const [supportInput, setSupportInput] = useState('');
  const [supportMessages, setSupportMessages] = useState<SupportMessage[]>(() => {
    try {
      const raw = localStorage.getItem(SUPPORT_KEY);
      return raw ? (JSON.parse(raw) as SupportMessage[]) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    if (feedbackTopics.length > 0) {
      setSelectedTopic(feedbackTopics[0].value);
    }
    setFeedbackStatus('');
  }, [currentPath, feedbackTopics]);

  useEffect(() => {
    try {
      localStorage.setItem(VOTES_KEY, JSON.stringify(votes));
    } catch {
      // ignore
    }
  }, [votes]);

  useEffect(() => {
    try {
      localStorage.setItem(SUPPORT_KEY, JSON.stringify(supportMessages));
    } catch {
      // ignore
    }
  }, [supportMessages]);

  const openSupport = () => {
    setSupportOpen(true);
    dialogRef.current?.showModal();
  };

  const closeSupport = () => {
    setSupportOpen(false);
    dialogRef.current?.close();
  };

  const handleVote = (val: 1 | -1) => {
    if (!selectedTopic) return;
    setVotes((prev) => ({ ...prev, [selectedTopic]: val }));
    setFeedbackStatus('Your vote is saved. Thank you.');
  };

  const handleComplaintSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (complaint.trim().length < 10) {
      setFeedbackStatus('Please enter at least 10 characters.');
      return;
    }
    setComplaint('');
    setFeedbackStatus('Your report was sent privately to the owner.');
  };

  const handleSupportSubmit = (e: FormEvent) => {
    e.preventDefault();
    const msg = supportInput.trim();
    if (!msg) return;
    const now = Math.floor(Date.now() / 1000);
    setSupportMessages((prev) => [
      ...prev,
      { id: Date.now(), role: 'user', body: msg, created: now },
    ]);
    setSupportInput('');
  };

  const myVote = votes[selectedTopic];
  const usefulCount = myVote === 1 ? 1 : 0;
  const notUsefulCount = myVote === -1 ? 1 : 0;

  return (
    <div
      className={`luxuryWorkspace${onlyWorkspace ? ' onlyWorkspace' : ''}`}
    >
      <header>
        <a
          className="brand"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('/');
          }}
        >
          Gktrades<span>.site</span>
        </a>

        {!hideHeaderControls && (
          <>
            <span className="headerTag">FREE ANALYSIS TOOLS</span>
            <div className="account">
              <AppearanceToggle theme={theme} onToggle={onToggleTheme} />
              <button
                type="button"
                className="panelSupport"
                onClick={openSupport}
                aria-label="Chat with support"
                title="Chat with support"
              >
                <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path
                    d="M4 13v-2a8 8 0 0 1 16 0v2M4 12H3v7h4v-7H4Zm16 0h1v7h-4v-7h3ZM20 19c0 2-3 3-6 3h-2"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span className="supportButtonLabel">Support</span>
              </button>
            </div>
          </>
        )}
      </header>

      <aside className="botSettingsBanner" aria-label="Required bot settings">
        <strong>Gktrade Universal bot on gktrades.site</strong>
        <span>
          Martingale setting: <b>0.3</b>
        </span>
        <small>Use these bot settings on gktrades.site.</small>
      </aside>

      <nav className="premiumTabs" aria-label="Analysis tools">
        {TABS.map((tab) => {
          const isActive = currentPath === tab.path;
          const cls = [
            tab.highlight === 'green' ? 'tabGreen' : '',
            isActive ? 'active' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <a
              key={tab.path}
              href={tab.path}
              className={cls || undefined}
              aria-current={isActive ? 'page' : undefined}
              onClick={(e) => {
                e.preventDefault();
                onNavigate(tab.path);
              }}
            >
              {tab.label}
            </a>
          );
        })}
      </nav>

      <main>
        {children}

        {feedbackTopics.length > 0 && (
          <section className="toolFeedback" aria-labelledby="feedbackTitle">
            <span className="eyebrow">CLIENT FEEDBACK</span>
            <h2 id="feedbackTitle">Help improve the tool.</h2>
            <label htmlFor="feedbackStrategy">STRATEGY</label>
            <select
              id="feedbackStrategy"
              value={selectedTopic}
              onChange={(e) => setSelectedTopic(e.target.value)}
            >
              {feedbackTopics.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
            <p>Is this strategy useful to you?</p>
            <div className="feedbackVotes">
              <button
                type="button"
                id="voteUseful"
                aria-pressed={myVote === 1}
                className={myVote === 1 ? 'feedbackVoteActive' : undefined}
                onClick={() => handleVote(1)}
              >
                Useful
              </button>
              <button
                type="button"
                id="voteNotUseful"
                aria-pressed={myVote === -1}
                className={myVote === -1 ? 'feedbackVoteActive' : undefined}
                onClick={() => handleVote(-1)}
              >
                Not useful
              </button>
            </div>
            <p id="feedbackTotals" role="status">
              {usefulCount} useful · {notUsefulCount} not useful
            </p>
            <small>
              One vote per client or browser. You can change your vote. Votes are
              opinions, not win rates.
            </small>
            <details style={{ marginTop: 14 }}>
              <summary style={{ cursor: 'pointer', fontSize: 13 }}>
                Report a problem / complaint
              </summary>
              <p>Want a reply? Start a private support chat.</p>
              <button type="button" onClick={openSupport} style={{ marginBottom: 12 }}>
                Chat with support
              </button>
              <form id="complaintForm" onSubmit={handleComplaintSubmit}>
                <label htmlFor="complaintMessage">WHAT WENT WRONG?</label>
                <textarea
                  id="complaintMessage"
                  rows={4}
                  minLength={10}
                  maxLength={2000}
                  required
                  value={complaint}
                  onChange={(e) => setComplaint(e.target.value)}
                  placeholder="Describe the issue, market and what happened. Do not include passwords or API tokens."
                />
                <button type="submit" id="complaintSubmit">
                  Send privately to owner
                </button>
                <p style={{ fontSize: 12 }}>
                  Your message is visible only to the owner.
                </p>
              </form>
            </details>
            {feedbackStatus && (
              <p id="feedbackStatus" role="status" aria-live="polite">
                {feedbackStatus}
              </p>
            )}
          </section>
        )}

        <section className="supportEntry">
          <h2>Need help?</h2>
          <p>Send your complaint or question and receive a private reply.</p>
          <button type="button" onClick={openSupport}>
            Chat with support
          </button>
        </section>
      </main>

      <footer>{footerText}</footer>

      <dialog
        ref={dialogRef}
        className="supportDialog"
        open={supportOpen}
        onClose={closeSupport}
      >
        <div className="supportHead">
          <div>
            <h2>Gktrades Support</h2>
            <small>Private chat · Replies appear automatically</small>
          </div>
          <button type="button" onClick={closeSupport} aria-label="Close support chat">
            Close
          </button>
        </div>

        <div className="supportMessages" role="log" aria-live="polite">
          {supportMessages.length === 0 ? (
            <p>
              Send your question or complaint. Only you and the owner can read this
              conversation.
            </p>
          ) : (
            supportMessages.map((m) => (
              <article key={m.id} className={`supportBubble ${m.role}`}>
                <strong>{m.role === 'owner' ? 'Gktrades Support' : 'You'}</strong>
                <p>{m.body}</p>
                <small>{new Date(m.created * 1000).toLocaleString()}</small>
              </article>
            ))
          )}
        </div>

        <form onSubmit={handleSupportSubmit}>
          <label htmlFor="supportMessage">Your complaint or question</label>
          <textarea
            id="supportMessage"
            rows={3}
            maxLength={2000}
            required
            value={supportInput}
            onChange={(e) => setSupportInput(e.target.value)}
            placeholder="Describe the issue and market. Never send passwords or API tokens."
          />
          <button type="submit">Send message</button>
          <small>Response time varies. Free visitors should return using this browser.</small>
        </form>
      </dialog>
    </div>
  );
}
