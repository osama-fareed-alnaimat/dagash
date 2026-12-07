/** Final ranking shown when the game is over. */
import { motion } from 'framer-motion';
import type { GameView } from '../engine/types';
import { useI18n } from '../i18n';
import type { GameClient } from '../net/client';
import { Avatar, fmt } from './common';

export default function GameOver({ client, view, onLeave }: { client: GameClient; view: GameView; onLeave: () => void }) {
  const { t } = useI18n();
  const ranking = (view.ranking ?? []).map((id) => view.players.find((p) => p.id === id)).filter((p) => !!p);
  const winner = ranking[0];

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="panel w-full max-w-sm bg-ink-800 p-6">
        <h2 className="text-center text-2xl font-bold">{t('over.title')}</h2>
        {winner && <p className="mt-2 text-center text-xl font-bold">{t('over.winner', { a: winner.name })}</p>}
        <ol className="mt-5 flex flex-col gap-2">
          {ranking.map((p, i) => (
            <motion.li
              key={p.id}
              initial={{ x: 30, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              transition={{ delay: 0.15 * i }}
              className={`flex items-center gap-3 rounded-md p-2 ${i === 0 ? 'bg-gold/15' : 'bg-ink-700'}`}
            >
              <span className="w-6 text-center text-sm font-semibold text-muted">{i + 1}</span>
              <Avatar name={p.name} color={p.color} size={34} />
              <span className="flex-1 truncate font-bold">{p.name}</span>
              <span className="text-sm text-muted">
                {p.chips > 0 ? t('over.chips', { n: fmt(p.chips) }) : t('over.out', { n: p.eliminatedRound ?? '-' })}
              </span>
            </motion.li>
          ))}
        </ol>
        <div className="mt-6 flex flex-col gap-2">
          {view.allowed.newGame ? (
            <button className="btn-primary py-3" onClick={() => client.sendAction({ type: 'NEW_GAME' })}>
              {t('game.newGame')}
            </button>
          ) : (
            <p className="text-center text-sm text-muted">{t('over.waitHost')}</p>
          )}
          <button className="btn-ghost" onClick={onLeave}>
            {t('game.leave')}
          </button>
        </div>
      </motion.div>
    </div>
  );
}
