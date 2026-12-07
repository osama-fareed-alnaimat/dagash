/**
 * The game table: seats around a green felt table (my seat always at the
 * bottom), centre info, chip animations, reactions, action bar, log/chat.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { GameView, PublicPlayer } from '../engine/types';
import { useI18n } from '../i18n';
import type { ClientSnapshot, GameClient } from '../net/client';
import ActionBar from './ActionBar';
import { Chips, fmt, LangToggle, SoundToggle, useNow } from './common';
import { IconChat, IconExit, IconStop } from './icons';
import GameOver from './GameOver';
import Seat from './Seat';
import SidePanel from './SidePanel';
import { playSound } from './sound';

interface Props {
  client: GameClient;
  snap: ClientSnapshot;
  onLeave: () => void;
}

interface Pos {
  x: number;
  y: number;
  /** Vertical anchor in % of the seat height: bottom seats grow upwards, top seats downwards. */
  anchor: number;
}

/** Seat positions (percent of the table area), clockwise, starting with me at the bottom. */
function useSeatPositions(view: GameView): Map<string, Pos> {
  return useMemo(() => {
    const seated = view.players.filter((p) => p.seat !== null).sort((a, b) => (a.seat ?? 0) - (b.seat ?? 0));
    const meIdx = Math.max(0, seated.findIndex((p) => p.id === view.you));
    const ordered = [...seated.slice(meIdx), ...seated.slice(0, meIdx)];
    const map = new Map<string, Pos>();
    const n = ordered.length;
    ordered.forEach((p, i) => {
      // 90° = bottom of the screen; increasing angle goes clockwise on screen.
      const angle = ((90 + (i * 360) / n) * Math.PI) / 180;
      const sin = Math.sin(angle);
      map.set(p.id, { x: 50 + 40 * Math.cos(angle), y: 50 + 41 * sin, anchor: -50 - 40 * sin });
    });
    return map;
  }, [view.players, view.you]);
}

interface Flight {
  key: string;
  from: Pos;
  to: Pos;
}
interface Reaction {
  key: number;
  playerId: string;
  emoji: string;
}

export default function Table({ client, snap, onLeave }: Props) {
  const { t, dir } = useI18n();
  const view = snap.view!;
  const now = useNow(200);
  const positions = useSeatPositions(view);
  const [panelOpen, setPanelOpen] = useState(false);
  const [tab, setTab] = useState<'log' | 'chat'>('log');
  const [flights, setFlights] = useState<Flight[]>([]);
  const [reactions, setReactions] = useState<Reaction[]>([]);
  const [seenChat, setSeenChat] = useState(snap.chat.length);

  const name = (id: string | null | undefined) => view.players.find((p) => p.id === id)?.name ?? '?';

  // ---------------- timers (relative to when the view arrived)
  const remainingMs = view.timer ? Math.max(0, snap.viewAt + view.timer.remainingMs - now) : 0;
  const secondsLeft = Math.ceil(remainingMs / 1000);
  const timerFraction = view.timer && view.timer.totalMs > 0 ? remainingMs / view.timer.totalMs : 0;
  const myTurn = view.allowed.accept || view.allowed.pass !== null;

  // ---------------- sounds
  const prev = useRef({ phase: view.phase, myTurn, logId: view.log.at(-1)?.id ?? 0, sec: secondsLeft });
  useEffect(() => {
    const p = prev.current;
    if (view.phase !== p.phase) {
      if (view.phase === 'DEAL') {
        const count = view.players.filter((x) => x.inRound).length * view.config.cardsPerPlayer;
        for (let i = 0; i < Math.min(count, 8); i++) window.setTimeout(() => playSound('deal'), i * 110);
      }
      if (view.phase === 'SHOWDOWN' && view.group) {
        // "Dagash all": my own result decides the sound.
        playSound('flip');
        const mine = view.players.find((x) => x.id === view.you);
        const iWon = view.bankerId === view.you ? view.group.bankerWonAll : mine?.status === 'won';
        const iLost = view.bankerId === view.you ? !view.group.bankerWonAll : mine?.status === 'lost';
        if (iWon || iLost) window.setTimeout(() => playSound(iWon ? 'win' : 'funny'), 650);
      } else if (view.phase === 'SHOWDOWN' && view.showdown) {
        playSound('flip');
        const involved = view.showdown.targetId === view.you || view.bankerId === view.you;
        if (involved && view.showdown.winner !== 'push') {
          const iWon = (view.showdown.winner === 'target') === (view.showdown.targetId === view.you);
          window.setTimeout(() => playSound(iWon ? 'win' : 'funny'), 650);
        }
      }
      if (view.phase === 'GAME_OVER') playSound(view.ranking?.[0] === view.you ? 'win' : 'lose');
    }
    if (myTurn && !p.myTurn) playSound('turn');
    for (const e of view.log) {
      if (e.id <= p.logId) continue;
      if (e.key === 'log.dagash') playSound('dagash');
      else if (e.key === 'log.raise' || e.key === 'log.allIn' || e.key === 'log.fold') playSound('chip');
    }
    if (myTurn && secondsLeft !== p.sec && secondsLeft <= 5 && secondsLeft > 0) playSound('tick');
    prev.current = { phase: view.phase, myTurn, logId: view.log.at(-1)?.id ?? 0, sec: secondsLeft };
  }, [view, myTurn, secondsLeft]);

  // ---------------- chips flying between banker and player when a duel settles
  const settled = useRef(`${view.round}:${view.results.length}`);
  useEffect(() => {
    const key = `${view.round}:${view.results.length}`;
    if (key === settled.current) return;
    const [oldRound, oldLen] = settled.current.split(':').map(Number);
    settled.current = key;
    const fresh = oldRound === view.round ? view.results.slice(oldLen) : view.results;
    const banker = positions.get(view.bankerId ?? '');
    const add: Flight[] = [];
    for (const r of fresh) {
      const target = positions.get(r.targetId);
      if (!banker || !target || r.amount === 0) continue;
      const [from, to] = r.amount > 0 ? [banker, target] : [target, banker];
      add.push({ key: `${key}-${r.targetId}`, from, to });
    }
    if (add.length === 0) return;
    setFlights((f) => [...f, ...add]);
    window.setTimeout(() => playSound('chip'), 250);
    window.setTimeout(() => setFlights((f) => f.filter((x) => !add.includes(x))), 1600);
  }, [view.results, view.round, view.bankerId, positions]);

  // ---------------- emoji reactions
  useEffect(() => {
    let n = 0;
    return client.onReaction((playerId, emoji) => {
      n += 1;
      const r = { key: Date.now() + n, playerId, emoji };
      setReactions((list) => [...list.slice(-8), r]);
      window.setTimeout(() => setReactions((list) => list.filter((x) => x !== r)), 2600);
    });
  }, [client]);

  // ---------------- chat unread badge
  useEffect(() => {
    if (panelOpen && tab === 'chat') setSeenChat(snap.chat.length);
  }, [panelOpen, tab, snap.chat.length]);
  const unread = Math.max(0, snap.chat.length - seenChat);

  const seated = view.players.filter((p) => p.seat !== null);
  const duelTarget = view.duel ? view.players.find((p) => p.id === view.duel!.targetId) : undefined;
  const phaseSecondsLeft = view.phase === 'ROUND_END' ? secondsLeft : 0;

  const confirmEnd = () => {
    if (window.confirm(t('game.confirmEnd'))) client.sendAction({ type: 'END_GAME' });
  };

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-ink-800 lg:flex-row">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="flex items-center gap-1.5 border-b border-line bg-ink-900 px-2 py-1.5">
          <button className="btn-icon" onClick={onLeave} aria-label={t('game.leave')} title={t('game.leave')}>
            <IconExit />
          </button>
          {view.allowed.endGame && (
            <button className="btn-icon" onClick={confirmEnd} aria-label={t('game.endGame')} title={t('game.endGame')}>
              <IconStop />
            </button>
          )}
          <div className="flex min-w-0 flex-1 items-center justify-center gap-2 text-xs text-muted">
            <span className="whitespace-nowrap font-semibold text-white">{t('game.round', { n: view.round })}</span>
            <span className="hidden font-mono sm:inline" dir="ltr">
              {client.isLocal ? 'DEBUG' : client.code}
            </span>
          </div>
          {view.config.winTarget > 0 && (
            <div className="hidden items-center gap-1.5 rounded-md bg-ink-700 px-2 py-1 text-xs sm:flex">
              <span className="text-muted">{t('game.goal')}</span>
              <Chips amount={view.config.winTarget} className="font-semibold text-gold" />
            </div>
          )}
          <SoundToggle />
          <LangToggle />
          <button className="btn-icon relative lg:hidden" onClick={() => setPanelOpen(true)} aria-label={t('chat.tabChat')}>
            <IconChat />
            {unread > 0 && (
              <span className="absolute -end-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold text-white">
                {unread}
              </span>
            )}
          </button>
        </header>

        {/* Table */}
        <div className="relative mx-auto min-h-0 w-full max-w-3xl flex-1" dir="ltr">
          <div className="felt absolute inset-x-[10%] inset-y-[14%] rounded-[50%]" />

          {/* Centre: the duel bet and the result */}
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-center">
            <motion.div
              key={`${view.phase}-${view.currentTargetId}-${view.duel?.bet}`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="flex max-w-[50%] flex-col items-center gap-1.5"
              dir={dir}
            >
              {(view.phase === 'ANTE' || view.phase === 'DEAL') && <span className="text-xs text-white/70">{t(`game.phase.${view.phase}`)}</span>}
              {view.phase === 'DAGASH' && view.currentTargetId && (
                <span className="text-xs text-white/70">
                  {view.config.priceBy === 'player'
                    ? t('game.playerOffering', { a: name(view.bankerId), b: name(view.currentTargetId) })
                    : view.config.priceBy === 'bankerOffer'
                      ? t('game.bankerOffering', { a: name(view.bankerId), b: name(view.currentTargetId) })
                      : t('game.bankerDeciding', { a: name(view.bankerId), b: name(view.currentTargetId) })}
                </span>
              )}
              {view.duel && (view.phase === 'RESPONSE' || view.phase === 'SHOWDOWN') && duelTarget && (
                <>
                  <span className="rounded bg-black/30 px-2 py-0.5 text-[11px] text-white/80">
                    {t('game.duel', { a: name(view.bankerId), b: duelTarget.name })}
                  </span>
                  <ChipStack amount={view.duel.bet} big />
                </>
              )}
              {view.group && view.phase === 'RESPONSE' && (
                <span className="rounded bg-danger px-2 py-0.5 text-[11px] font-semibold text-white">{t('game.dagashAllLabel', { a: name(view.bankerId) })}</span>
              )}
              {view.phase === 'SHOWDOWN' && view.group?.bankerWonAll && (
                <motion.span initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.6 }} className="rounded bg-black/40 px-2 py-0.5 text-sm font-semibold text-gold">
                  {t('game.sweep', { a: name(view.bankerId) })}
                </motion.span>
              )}
              {view.phase === 'SHOWDOWN' && view.showdown && !view.group && (
                <motion.span initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.6 }} className="rounded bg-black/40 px-2 py-0.5 text-sm font-semibold text-gold">
                  {view.showdown.winner === 'push'
                    ? t('status.push')
                    : t('game.wins', { a: name(view.showdown.winner === 'banker' ? view.bankerId : view.showdown.targetId) })}
                </motion.span>
              )}
            </motion.div>
          </div>

          {/* Antes on the table */}
          {seated.map((p) => {
            const pos = positions.get(p.id);
            if (!pos || p.ante <= 0 || p.id === view.duel?.targetId) return null;
            return (
              <motion.div
                key={`ante-${p.id}-${view.round}`}
                className="absolute -translate-x-1/2 -translate-y-1/2"
                initial={{ left: `${pos.x}%`, top: `${pos.y}%`, opacity: 0 }}
                animate={{ left: `${pos.x + (50 - pos.x) * 0.45}%`, top: `${pos.y + (50 - pos.y) * 0.45}%`, opacity: 1 }}
                transition={{ duration: 0.4, ease: 'easeOut' }}
              >
                <ChipStack amount={p.ante} />
              </motion.div>
            );
          })}

          {/* Seats */}
          {seated.map((p) => (
            <SeatAt key={p.id} pos={positions.get(p.id)} player={p} view={view} timeLeft={view.timer?.playerId === p.id ? timerFraction : null} secondsLeft={secondsLeft} />
          ))}

          {/* Chips moving to the winner */}
          {flights.map((f) =>
            [0, 1, 2, 3].map((i) => (
              <motion.div
                key={`${f.key}-${i}`}
                className="pointer-events-none absolute z-20 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-accent"
                initial={{ left: `${f.from.x}%`, top: `${f.from.y}%`, opacity: 1 }}
                animate={{ left: `${f.to.x}%`, top: `${f.to.y}%`, opacity: [1, 1, 0] }}
                transition={{ duration: 0.8, delay: 0.5 + i * 0.06, ease: 'easeInOut' }}
              />
            )),
          )}

          {/* Floating emoji reactions */}
          <AnimatePresence>
            {reactions.map((r) => {
              const pos = positions.get(r.playerId);
              if (!pos) return null;
              return (
                <motion.div
                  key={r.key}
                  className="pointer-events-none absolute z-30 -translate-x-1/2 text-3xl"
                  style={{ left: `${pos.x}%` }}
                  initial={{ top: `${pos.y - 6}%`, opacity: 0 }}
                  animate={{ top: `${pos.y - 16}%`, opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.5 }}
                >
                  {r.emoji}
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>

        {/* Actions */}
        <div
          className="mx-auto flex min-h-[6.5rem] w-full max-w-3xl flex-col justify-center border-t border-line bg-ink-900 p-3 lg:mb-2 lg:rounded-lg lg:border"
          style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
        >
          <ActionBar client={client} view={view} phaseSecondsLeft={phaseSecondsLeft} />
        </div>
      </div>

      {/* Log / chat: side column on desktop, sheet on mobile */}
      <aside className="hidden w-80 border-s border-line bg-ink-900 lg:flex lg:flex-col">
        <SidePanel client={client} view={view} chat={snap.chat} tab={tab} onTab={setTab} />
      </aside>
      <AnimatePresence>
        {panelOpen && (
          <motion.div className="fixed inset-0 z-40 flex flex-col justify-end bg-black/50 lg:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setPanelOpen(false)}>
            <motion.div
              className="flex h-[70dvh] flex-col rounded-t-xl border-t border-line bg-ink-900"
              initial={{ y: 400 }}
              animate={{ y: 0 }}
              exit={{ y: 400 }}
              transition={{ duration: 0.25, ease: 'easeOut' }}
              onClick={(e) => e.stopPropagation()}
            >
              <button className="mx-auto my-2 h-1 w-10 rounded-full bg-ink-500" onClick={() => setPanelOpen(false)} aria-label={t('ui.close')} />
              <SidePanel client={client} view={view} chat={snap.chat} tab={tab} onTab={setTab} onReact={() => setPanelOpen(false)} />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {view.phase === 'GAME_OVER' && <GameOver client={client} view={view} onLeave={onLeave} />}
    </div>
  );
}

function SeatAt({ pos, player, view, timeLeft, secondsLeft }: { pos?: Pos; player: PublicPlayer; view: GameView; timeLeft: number | null; secondsLeft: number }) {
  if (!pos) return null;
  return (
    <motion.div
      className="absolute z-10"
      style={{ translateX: '-50%', translateY: `${pos.anchor}%` }}
      initial={false}
      animate={{ left: `${pos.x}%`, top: `${pos.y}%` }}
      transition={{ duration: 0.4, ease: 'easeOut' }}
    >
      <Seat player={player} view={view} isMe={player.id === view.you} timeLeft={timeLeft} secondsLeft={secondsLeft} />
    </motion.div>
  );
}

/** A small flat stack of chips with the amount next to it. */
function ChipStack({ amount, big = false }: { amount: number; big?: boolean }) {
  const size = big ? 18 : 13;
  const count = big ? 3 : 2;
  return (
    <div className="flex items-center gap-1.5" dir="ltr">
      <div className="relative" style={{ width: size, height: size + (count - 1) * 3 }}>
        {Array.from({ length: count }, (_, i) => (
          <span
            key={i}
            className="absolute left-0 rounded-full border-2 border-dashed border-white/90"
            style={{ width: size, height: size, bottom: i * 3, background: i % 2 ? '#3f7cc4' : '#c0573e' }}
          />
        ))}
      </div>
      <span className={`rounded bg-black/45 px-1.5 font-semibold tabular-nums text-white ${big ? 'text-sm' : 'text-[11px]'}`}>{fmt(amount)}</span>
    </div>
  );
}
