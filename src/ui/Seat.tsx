/**
 * One player's seat: cards above a round avatar, and a dark plate with the
 * name and chips underneath (like a classic online card table).
 */
import { motion } from 'framer-motion';
import type { GameView, PublicPlayer } from '../engine/types';
import { useI18n } from '../i18n';
import CardView from './CardView';
import { Avatar, Chips } from './common';

interface Props {
  player: PublicPlayer;
  view: GameView;
  isMe: boolean;
  /** 0..1 of the decision time left, or null when this seat is not on the clock. */
  timeLeft: number | null;
  secondsLeft: number;
}

/** Thin ring around the avatar that empties as the decision timer runs down. */
function CountdownRing({ fraction, size }: { fraction: number; size: number }) {
  const r = size / 2 - 2;
  const c = 2 * Math.PI * r;
  const color = fraction > 0.3 ? '#23a45b' : '#d04a3a';
  return (
    <svg className="pointer-events-none absolute inset-0 -rotate-90" width={size} height={size} aria-hidden>
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        stroke={color}
        strokeWidth="3"
        fill="none"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - fraction)}
        style={{ transition: 'stroke-dashoffset 0.25s linear' }}
      />
    </svg>
  );
}

/** Status tag colours: mostly neutral, colour only for outcomes. */
const STATUS_STYLE: Record<string, string> = {
  thinking: 'bg-white text-ink-900',
  challenged: 'bg-gold text-ink-900',
  won: 'bg-accent text-white',
  lost: 'bg-danger text-white',
  disconnected: 'bg-danger text-white',
};

export default function Seat({ player, view, isMe, timeLeft, secondsLeft }: Props) {
  const { t } = useI18n();
  const isBanker = player.id === view.bankerId;
  const avatar = isMe ? 52 : 44;
  const ring = avatar + 10;
  const status = !player.connected && !player.isBot ? 'disconnected' : player.status;
  const out = player.role === 'spectator';
  const folded = player.status === 'folded' || player.status === 'passed';
  const winner =
    view.phase === 'SHOWDOWN' &&
    view.showdown &&
    ((view.showdown.winner === 'target' && view.showdown.targetId === player.id) || (view.showdown.winner === 'banker' && isBanker));
  const n = player.cards.length;

  return (
    <div className="flex w-[104px] flex-col items-center text-center">
      {/* Status tag */}
      <div className="mb-1 h-5">
        {status !== 'idle' && (
          <motion.span
            key={status}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${STATUS_STYLE[status] ?? 'bg-ink-900/90 text-gray-300'}`}
          >
            {t(`status.${status}`)}
          </motion.span>
        )}
      </div>

      {/* Cards (fanned) sitting on top of the avatar */}
      <div className="relative z-10 -mb-3 flex justify-center" dir="ltr">
        {player.cards.map((c, i) => (
          <div key={`${view.round}-${i}`} className={i > 0 ? '-ms-3' : ''}>
            <CardView
              card={c}
              size={isMe ? (n > 2 ? 'md' : 'lg') : 'sm'}
              dealDelay={0.12 * i}
              tilt={n > 1 ? (i - (n - 1) / 2) * 8 : 0}
              highlight={!!winner}
              dim={folded}
            />
          </div>
        ))}
      </div>

      {/* Avatar + timer ring + banker button */}
      <div className="relative flex items-center justify-center" style={{ width: ring, height: ring }}>
        {timeLeft !== null && <CountdownRing fraction={timeLeft} size={ring} />}
        <Avatar name={player.name} color={player.color} size={avatar} dim={out || !player.connected} />
        {isBanker && (
          <span
            className="absolute -end-1 bottom-0 flex h-5 w-5 items-center justify-center rounded-full bg-white text-[10px] font-bold text-ink-900 shadow"
            title={t('game.banker')}
          >
            B
          </span>
        )}
      </div>

      {/* Name / chips plate */}
      <div className={`-mt-1 w-full rounded-md border px-1.5 py-1 ${isMe ? 'border-accent/60 bg-ink-900' : 'border-line bg-ink-900/95'}`}>
        <div className="truncate text-[11px] leading-tight text-muted">
          {player.name}
          {player.isBot ? ' ·bot' : ''}
        </div>
        <Chips amount={player.chips} className="text-[13px] font-semibold text-white" />
      </div>
      {timeLeft !== null && <div className="mt-0.5 text-[11px] tabular-nums text-muted">{secondsLeft}s</div>}
    </div>
  );
}
