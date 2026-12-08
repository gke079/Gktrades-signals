export interface SetupWindowState {
  key: string | null;
  since: number;
  rounds: number;
  invalid: string | null;
  until: number;
  prepareMs: number;
}

const PREPARE = 20000;
const NOTICE = 4000;
const MAX = 5;

export const SetupWindow = {
  create(): SetupWindowState {
    return {
      key: null,
      since: 0,
      rounds: 0,
      invalid: null,
      until: 0,
      prepareMs: PREPARE,
    };
  },

  select(
    s: SetupWindowState,
    key: string,
    prepareMs = PREPARE,
    onNotify?: (msg: string) => void
  ) {
    Object.assign(s, SetupWindow.create(), {
      key,
      since: Date.now(),
      prepareMs,
    });
    if (onNotify) onNotify('');
  },

  invalidate(
    s: SetupWindowState,
    reason = 'Market conditions changed. Stop the bot; finding another volatility.',
    onNotify?: (msg: string) => void
  ) {
    if (!s.invalid) {
      s.invalid = reason;
      s.until = Date.now() + NOTICE;
      if (onNotify) onNotify(reason);
    }
  },

  check(
    s: SetupWindowState,
    key: string,
    valid: boolean,
    onNotify?: (msg: string) => void
  ): boolean {
    if (s.key && (!valid || s.key !== key)) {
      SetupWindow.invalidate(
        s,
        'Market conditions changed. Stop the bot; finding another volatility.',
        onNotify
      );
    }
    return !s.invalid;
  },

  remaining(s: SetupWindowState): number {
    return s.key
      ? Math.max(
          0,
          Math.ceil(((s.prepareMs || PREPARE) - (Date.now() - s.since)) / 1000)
        )
      : 20;
  },

  ready(s: SetupWindowState): boolean {
    return (
      !!s.key &&
      !s.invalid &&
      s.rounds < MAX &&
      SetupWindow.remaining(s) === 0
    );
  },

  complete(s: SetupWindowState, onNotify?: (msg: string) => void) {
    s.rounds += 1;
    if (s.rounds >= MAX) {
      SetupWindow.invalidate(
        s,
        '5 rounds completed. Stop the bot; scanning another volatility.',
        onNotify
      );
    }
  },

  label(s: SetupWindowState): string {
    if (s.invalid) return 'STOP THE BOT · SETUP ENDED';
    const rem = SetupWindow.remaining(s);
    return rem > 0 ? `PREPARE · ${rem}s` : 'READY · WAIT FOR ENTRY';
  },

  detail(s: SetupWindowState): string {
    if (s.invalid) return s.invalid;
    const rem = SetupWindow.remaining(s);
    return (
      (rem > 0
        ? 'Set your bot now. Entry signals begin after preparation. '
        : 'Use only fresh entry signals. ') +
      `Rounds ${s.rounds}/5 · Maximum 5 runs per setup.`
    );
  },
};
