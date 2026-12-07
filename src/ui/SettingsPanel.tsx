/** Rule settings in the lobby. Only the host can edit; everybody can see them. */
import { useEffect, useState } from 'react';
import { CONFIG_LIMITS } from '../engine/config';
import type { GameConfig } from '../engine/types';
import { useI18n } from '../i18n';
import type { GameClient } from '../net/client';

type NumKey = 'hostStartingChips' | 'sweepMultiplier' | 'startingChips' | 'baseBet' | 'winTarget' | 'winMultiplier' | 'minRank' | 'cardsPerPlayer' | 'maxRaises' | 'raiseMultiplier' | 'decisionSeconds' | 'maxPlayers';
type SelectKey = 'priceBy' | 'bankerSelection' | 'targetWinPays' | 'tieRule' | 'bankerTimeoutAction' | 'challengedTimeoutAction' | 'bankerResponseTimeoutAction';

const NUMBERS: NumKey[] = ['hostStartingChips', 'startingChips', 'sweepMultiplier', 'baseBet', 'winTarget', 'winMultiplier', 'minRank', 'cardsPerPlayer', 'maxRaises', 'raiseMultiplier', 'decisionSeconds', 'maxPlayers'];
const SELECTS: Record<SelectKey, { value: string; label: string }[]> = {
  priceBy: [
    { value: 'bankerOffer', label: 'cfg.opt.bankerOffer' },
    { value: 'player', label: 'cfg.opt.player' },
    { value: 'banker', label: 'cfg.opt.banker' },
  ],
  bankerSelection: [
    { value: 'richest', label: 'cfg.opt.richest' },
    { value: 'rotate', label: 'cfg.opt.rotate' },
  ],
  targetWinPays: [
    { value: 'doubleChips', label: 'cfg.opt.doubleChips' },
    { value: 'bet', label: 'cfg.opt.bet' },
  ],
  tieRule: [
    { value: 'suit', label: 'cfg.tieRule.suit' },
    { value: 'push', label: 'cfg.tieRule.push' },
  ],
  bankerTimeoutAction: [
    { value: 'pass', label: 'cfg.opt.pass' },
    { value: 'dagash', label: 'cfg.opt.dagash' },
  ],
  challengedTimeoutAction: [
    { value: 'fold', label: 'cfg.opt.fold' },
    { value: 'accept', label: 'cfg.opt.accept' },
  ],
  bankerResponseTimeoutAction: [
    { value: 'fold', label: 'cfg.opt.fold' },
    { value: 'accept', label: 'cfg.opt.accept' },
  ],
};

function NumberField({ k, value, editable, onCommit }: { k: NumKey; value: number; editable: boolean; onCommit: (v: number) => void }) {
  const { t } = useI18n();
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const [min, max] = CONFIG_LIMITS[k] ?? [0, 1e9];
  const commit = () => {
    const n = Number(text);
    if (Number.isFinite(n) && n !== value) onCommit(n);
    else setText(String(value));
  };
  return (
    <label className="flex items-center justify-between gap-3">
      <span className="min-w-0 flex-1 text-sm text-gray-200">{t(`cfg.${k}`)}</span>
      <input
        type="number"
        inputMode="numeric"
        className="input !w-24 shrink-0 !px-2 !py-1.5 text-center !text-base"
        dir="ltr"
        min={min}
        max={max}
        value={text}
        disabled={!editable}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </label>
  );
}

export default function SettingsPanel({ client, config, editable }: { client: GameClient; config: GameConfig; editable: boolean }) {
  const { t } = useI18n();
  const set = (patch: Partial<GameConfig>) => client.sendAction({ type: 'SET_CONFIG', config: patch });

  return (
    <section className="panel flex flex-col gap-3 p-4">
      {!editable && <p className="text-sm text-muted">{t('cfg.onlyHost')}</p>}
      {NUMBERS.map((k) => (
        <NumberField key={k} k={k} value={config[k]} editable={editable} onCommit={(v) => set({ [k]: v })} />
      ))}
      {(Object.keys(SELECTS) as SelectKey[]).map((k) => (
        <label key={k} className="flex items-center justify-between gap-3">
          <span className="min-w-0 flex-1 text-sm text-gray-200">{t(`cfg.${k}`)}</span>
          <select
            className="input !w-auto max-w-[55%] shrink-0 !px-2 !py-1.5 !text-sm"
            value={config[k]}
            disabled={!editable}
            onChange={(e) => set({ [k]: e.target.value } as Partial<GameConfig>)}
          >
            {SELECTS[k].map((o) => (
              <option key={o.value} value={o.value} className="bg-ink-900">
                {t(o.label)}
              </option>
            ))}
          </select>
        </label>
      ))}
      <label className="flex items-center justify-between gap-3">
        <span className="min-w-0 flex-1 text-sm text-gray-200">{t('cfg.useTimer')}</span>
        <input
          type="checkbox"
          className="h-5 w-5 accent-[#23a45b]"
          checked={config.useTimer}
          disabled={!editable}
          onChange={(e) => set({ useTimer: e.target.checked })}
        />
      </label>
      <label className="flex items-center justify-between gap-3">
        <span className="min-w-0 flex-1 text-sm text-gray-200">{t('cfg.autoNextRound')}</span>
        <input
          type="checkbox"
          className="h-5 w-5 accent-[#23a45b]"
          checked={config.autoNextRound}
          disabled={!editable}
          onChange={(e) => set({ autoNextRound: e.target.checked })}
        />
      </label>
    </section>
  );
}
