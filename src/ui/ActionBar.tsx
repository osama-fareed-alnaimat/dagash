/**
 * Bottom action panel. Shows ONLY the actions allowed right now:
 * - banker: bet size + Pass / Dagash
 * - challenged player (or banker after a raise): bet size + Fold / Accept / Raise
 * - otherwise a status line, or the round summary.
 */
import { useState } from 'react';
import type { GameView } from '../engine/types';
import { useI18n } from '../i18n';
import type { GameClient } from '../net/client';
import { Avatar, fmt } from './common';
import { IconCheck } from './icons';
import { playSound, type SoundName } from './sound';

interface Props {
  client: GameClient;
  view: GameView;
  /** Seconds until the next round (ROUND_END with auto next round). */
  phaseSecondsLeft: number;
}

type Range = { min: number; max: number };

/** Preset buttons + number box + slider to choose an amount inside `range`. */
function BetPicker({ range, value, onChange, pot }: { range: Range; value: number; onChange: (v: number) => void; pot: number }) {
  const { t } = useI18n();
  const clamp = (v: number) => Math.min(range.max, Math.max(range.min, Math.round(v)));
  const presets: [string, number][] = [
    [t('bet.min'), range.min],
    [t('bet.pot'), pot],
    [t('bet.half'), range.max / 2],
    [t('bet.max'), range.max],
  ];
  const step = Math.max(1, Math.round((range.max - range.min) / 100));
  const fixed = range.min >= range.max;
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <div className="grid grid-cols-4 gap-1 sm:w-64">
        {presets.map(([label, v]) => (
          <button key={label} className="btn-dark !px-1 !py-1.5 text-xs" disabled={fixed} onClick={() => onChange(clamp(v))}>
            {label}
          </button>
        ))}
      </div>
      <div className="flex flex-1 items-center gap-3">
        <input
          type="number"
          inputMode="numeric"
          dir="ltr"
          className="input !w-28 !py-1.5 text-center !text-sm tabular-nums"
          value={value}
          min={range.min}
          max={range.max}
          disabled={fixed}
          onChange={(e) => onChange(Number(e.target.value))}
          onBlur={() => onChange(clamp(value))}
        />
        <input
          type="range"
          className="bet-slider w-full"
          dir="ltr"
          min={range.min}
          max={range.max}
          step={step}
          value={clamp(value)}
          disabled={fixed}
          onChange={(e) => onChange(Number(e.target.value))}
          aria-label={t('bet.amount')}
        />
      </div>
    </div>
  );
}

/** Full class names (Tailwind only sees classes written out in the source). */
const KIND_CLASS = { primary: 'btn-primary', danger: 'btn-danger', dark: 'btn-dark' } as const;

/** Big two-line action button (label + amount). */
function ActionButton({ kind, label, amount, onClick, icon }: { kind: 'primary' | 'danger' | 'dark'; label: string; amount?: string; onClick: () => void; icon?: boolean }) {
  return (
    <button className={`${KIND_CLASS[kind]} flex-col !gap-0 !py-2`} onClick={onClick}>
      <span className="flex items-center gap-1 text-sm font-bold uppercase tracking-wide">
        {icon && <IconCheck />}
        {label}
      </span>
      {amount && (
        <span className="text-xs font-medium tabular-nums opacity-85" dir="ltr">
          {amount}
        </span>
      )}
    </button>
  );
}

export default function ActionBar({ client, view, phaseSecondsLeft }: Props) {
  const { t } = useI18n();
  const a = view.allowed;
  const name = (id: string | null | undefined) => view.players.find((p) => p.id === id)?.name ?? '?';
  const me = view.players.find((p) => p.id === view.you);
  const act = (action: Parameters<GameClient['sendAction']>[0], sound: SoundName = 'click') => {
    playSound(sound);
    client.sendAction(action);
  };

  // ---------------- Round summary
  if (view.phase === 'ROUND_END') {
    const rows = view.players.filter((p) => p.inRound);
    return (
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between text-sm">
          <span className="font-semibold">{t('summary.title', { n: view.round })}</span>
          <span className="text-xs text-muted">
            {view.config.autoNextRound ? t('summary.nextIn', { n: phaseSecondsLeft }) : !a.nextRound ? t('summary.waitHost') : ''}
          </span>
        </div>
        {view.log.some((e) => e.key === 'log.sweep' && e.id > (view.log.find((x) => x.key === 'log.round' && x.params.n === view.round)?.id ?? 0)) && (
          <div className="rounded-md bg-gold/15 px-2 py-1 text-center text-sm font-semibold text-gold">{t('game.sweep', { a: name(view.bankerId) })}</div>
        )}
        <div className="no-scrollbar grid max-h-36 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
          {rows.map((p) => {
            const net = p.chips - (view.roundStartChips[p.id] ?? p.chips);
            const result = view.results.find((r) => r.targetId === p.id);
            return (
              <div key={p.id} className="flex items-center gap-2 rounded-md bg-ink-800 px-2 py-1.5">
                <Avatar name={p.name} color={p.color} size={22} />
                <span className="flex-1 truncate text-sm">
                  {p.name}
                  {p.id === view.bankerId && <span className="ms-1 text-xs text-muted">({t('game.banker')})</span>}
                  <span className="ms-2 text-xs text-muted">{result ? t(`summary.outcome.${result.outcome}`) : ''}</span>
                </span>
                <span className={`text-sm font-semibold tabular-nums ${net > 0 ? 'text-accent' : net < 0 ? 'text-red-400' : 'text-muted'}`} dir="ltr">
                  {net > 0 ? `+${fmt(net)}` : fmt(net)}
                </span>
              </div>
            );
          })}
        </div>
        {a.nextRound && (
          <button className="btn-primary" onClick={() => act({ type: 'NEXT_ROUND' })}>
            {t('game.nextRound')}
          </button>
        )}
      </div>
    );
  }

  // ---------------- My turn (banker or answering)
  const turnKey = `${view.round}-${view.phase}-${view.currentTargetId}-${view.duel?.raises ?? -1}`;
  if (a.pass || a.accept || a.offer || a.dagashAll) return <MyTurn key={turnKey} client={client} view={view} act={act} name={name} />;

  // ---------------- Someone else's turn
  let text = '';
  if (me?.role === 'spectator') text = me.eliminated ? t('game.youEliminated') : t('game.youSpectate');
  else if (me?.role === 'waiting') text = t('game.youSpectate');
  else if (view.phase === 'ANTE' || view.phase === 'DEAL' || view.phase === 'SHOWDOWN') text = t(`game.phase.${view.phase}`);
  else if (view.phase === 'DAGASH')
    text =
      view.config.priceBy === 'player'
        ? t('game.playerOffering', { a: name(view.bankerId), b: name(view.currentTargetId) })
        : view.config.priceBy === 'bankerOffer'
          ? t('game.bankerOffering', { a: name(view.bankerId), b: name(view.currentTargetId) })
          : t('game.bankerDeciding', { a: name(view.bankerId), b: name(view.currentTargetId) });
  else if (view.phase === 'RESPONSE' && view.duel)
    text = t('game.waitingFor', { a: name(view.duel.awaiting === 'target' ? view.duel.targetId : view.bankerId) });

  return <p className="py-3 text-center text-sm text-muted">{text}</p>;
}

function MyTurn({
  view,
  act,
  name,
}: {
  client: GameClient;
  view: GameView;
  act: (action: Parameters<GameClient['sendAction']>[0], sound?: SoundName) => void;
  name: (id: string | null | undefined) => string;
}) {
  const { t } = useI18n();
  const a = view.allowed;
  const duel = view.duel;
  const bankerRange = a.dagashRange;
  const allRange = a.dagashAll;
  const raiseRange = a.raise;
  const offerRange = a.offer;
  const [amount, setAmount] = useState(() => (offerRange ?? bankerRange ?? allRange ?? raiseRange)?.min ?? 0);

  // Negotiation: accept the price on the table (banker: "Dagash", player: "Approve") or counter-offer.
  if (duel?.offer && a.accept && offerRange) {
    const iAmBanker = view.you === view.bankerId;
    const from = iAmBanker ? duel.targetId : view.bankerId;
    return (
      <div className="flex flex-col gap-2.5">
        <p className="text-center text-sm">
          <span className="font-semibold text-gold">{t('game.yourTurn')}</span> {t('game.offerReceived', { a: name(from), n: fmt(duel.bet) })}
        </p>
        <BetPicker range={offerRange} value={amount} onChange={setAmount} pot={duel.bet * 2} />
        <div className="grid grid-cols-2 gap-2">
          <ActionButton
            kind="dark"
            label={t('game.counterBtn')}
            amount={fmt(clampTo(amount, offerRange))}
            onClick={() => act({ type: 'OFFER', amount: clampTo(amount, offerRange) }, 'chip')}
          />
          <ActionButton
            kind="primary"
            icon
            label={iAmBanker ? t('game.dagashBtn') : t('game.approve')}
            amount={fmt(duel.bet)}
            onClick={() => act({ type: 'ACCEPT' }, 'dagash')}
          />
        </div>
      </div>
    );
  }

  // First offer of the duel: the banker offers a player a price (or, in 'player' mode, the player offers the banker).
  if (offerRange) {
    const iAmBanker = view.you === view.bankerId;
    return (
      <div className="flex flex-col gap-2.5">
        <p className="text-center text-sm">
          <span className="font-semibold text-gold">{t('game.yourTurn')}</span>{' '}
          {iAmBanker ? t('game.bankerOfferPrompt', { a: name(view.currentTargetId) }) : t('game.offerPrompt', { a: name(view.bankerId) })}
        </p>
        <BetPicker range={offerRange} value={amount} onChange={setAmount} pot={offerRange.min * 2} />
        <div className={`grid gap-2 ${allRange ? 'grid-cols-2' : 'grid-cols-1'}`}>
          {allRange && (
            <ActionButton
              kind="danger"
              label={t('game.dagashAllBtn')}
              amount={fmt(clampTo(amount, allRange))}
              onClick={() => act({ type: 'DAGASH_ALL', amount: clampTo(amount, allRange) }, 'dagash')}
            />
          )}
          <ActionButton
            kind="primary"
            label={t('game.offerBtn')}
            amount={fmt(clampTo(amount, offerRange))}
            onClick={() => act({ type: 'OFFER', amount: clampTo(amount, offerRange) }, 'chip')}
          />
        </div>
      </div>
    );
  }

  // Banker while the first player is still choosing a price: "Dagash all" is possible now.
  if (allRange && !a.pass) {
    return (
      <div className="flex flex-col gap-2.5">
        <p className="text-center text-sm text-muted">{t('game.waitingOffer', { b: name(view.currentTargetId) })}</p>
        <BetPicker range={allRange} value={amount} onChange={setAmount} pot={allRange.min * 2} />
        <ActionButton
          kind="danger"
          label={t('game.dagashAllBtn')}
          amount={fmt(clampTo(amount, allRange))}
          onClick={() => act({ type: 'DAGASH_ALL', amount: clampTo(amount, allRange) }, 'dagash')}
        />
      </div>
    );
  }

  // Banker: choose the bet, then Dagash or Pass.
  if (a.pass) {
    const target = view.players.find((p) => p.id === a.pass);
    return (
      <div className="flex flex-col gap-2.5">
        <p className="text-center text-sm">
          <span className="font-semibold text-gold">{t('game.yourTurn')}</span> {t('game.youChallenge', { a: name(a.pass), n: fmt(target?.ante ?? 0) })}
        </p>
        {bankerRange && <BetPicker range={bankerRange} value={amount} onChange={setAmount} pot={(target?.ante ?? 0) * 2} />}
        <div className={`grid gap-2 ${allRange ? 'grid-cols-3' : 'grid-cols-2'}`}>
          <ActionButton kind="dark" label={t('game.passBtn')} onClick={() => act({ type: 'PASS', targetId: a.pass! })} />
          {allRange && (
            <ActionButton
              kind="danger"
              label={t('game.dagashAllBtn')}
              amount={fmt(clampTo(amount, allRange))}
              onClick={() => act({ type: 'DAGASH_ALL', amount: clampTo(amount, allRange) }, 'dagash')}
            />
          )}
          {a.dagash && bankerRange ? (
            <ActionButton
              kind="primary"
              label={t('game.dagashBtn')}
              amount={fmt(clampTo(amount, bankerRange))}
              onClick={() => act({ type: 'DAGASH', targetId: a.dagash!, amount: clampTo(amount, bankerRange) }, 'dagash')}
            />
          ) : (
            <span />
          )}
        </div>
      </div>
    );
  }

  // Answering a challenge or a raise: Fold / Accept / Raise.
  if (!duel) return null;
  const raisedByBanker = duel.awaiting === 'target' && duel.raises > 0;
  const prompt = view.group
    ? t('game.challengedAll', { a: name(view.bankerId), n: fmt(duel.bet) })
    : duel.awaiting === 'banker'
      ? t('game.raisedYou', { a: name(duel.targetId), n: fmt(duel.bet) })
      : raisedByBanker
        ? t('game.raisedYou', { a: name(view.bankerId), n: fmt(duel.bet) })
        : t('game.challengedYou', { a: name(view.bankerId), n: fmt(duel.bet) });
  const raiseTo = raiseRange ? clampTo(amount, raiseRange) : 0;
  return (
    <div className="flex flex-col gap-2.5">
      <p className="text-center text-sm">
        <span className="font-semibold text-gold">{t('game.yourTurn')}</span> {prompt}
      </p>
      {raiseRange && <BetPicker range={raiseRange} value={amount} onChange={setAmount} pot={duel.bet * 2} />}
      <div className="grid grid-cols-3 gap-2">
        <ActionButton kind="danger" label={t('game.fold')} amount={`−${fmt(a.foldCost)}`} onClick={() => act({ type: 'FOLD' })} />
        <ActionButton kind="dark" icon label={t('game.accept')} amount={fmt(duel.bet)} onClick={() => act({ type: 'ACCEPT' })} />
        {raiseRange ? (
          <ActionButton
            kind="primary"
            label={raiseTo >= raiseRange.max ? t('game.allIn') : t('game.raise')}
            amount={fmt(raiseTo)}
            onClick={() => act({ type: 'RAISE', amount: raiseTo }, 'chip')}
          />
        ) : (
          <span />
        )}
      </div>
    </div>
  );
}

function clampTo(v: number, r: Range): number {
  return Math.min(r.max, Math.max(r.min, Math.round(Number.isFinite(v) ? v : r.min)));
}
