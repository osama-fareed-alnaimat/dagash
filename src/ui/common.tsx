/** Small shared UI helpers: avatars, chip amounts, hooks, toasts, toggles. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { ClientSnapshot, GameClient } from '../net/client';
import { useI18n } from '../i18n';
import { IconMute, IconSound } from './icons';
import { isMuted, setMuted } from './sound';

/** localStorage key for the nickname. */
export const NAME_KEY = 'dagash.nickname';

/** Muted avatar colours that sit well on the dark theme. */
export const AVATAR_COLORS = ['#c0573e', '#3f7cc4', '#8a5cc2', '#c99a2e', '#2f9e8f', '#c24f7e', '#5a9e3a', '#d0743a'];

/** 1234567 → "1,234,567" (Latin digits in both languages, easier to compare). */
export function fmt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

export function Avatar({ name, color, size = 44, dim = false }: { name: string; color: number; size?: number; dim?: boolean }) {
  const initial = [...name.trim()][0]?.toUpperCase() ?? '?';
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-full font-semibold text-white"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.42,
        background: AVATAR_COLORS[color % AVATAR_COLORS.length],
        boxShadow: '0 0 0 3px #15171b',
        opacity: dim ? 0.4 : 1,
      }}
      aria-hidden
    >
      {initial}
    </div>
  );
}

/** Small round chip icon + amount. */
export function Chips({ amount, className = '' }: { amount: number; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 tabular-nums ${className}`} dir="ltr">
      <span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-accent" />
      {fmt(amount)}
    </span>
  );
}

/** Subscribe React to a GameClient. */
export function useClientSnapshot(client: GameClient): ClientSnapshot {
  return useSyncExternalStore(client.subscribe, client.getSnapshot);
}

/** Current time, refreshed every `ms` milliseconds. */
export function useNow(ms = 250): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return now;
}

export function ConnDot({ online }: { online: boolean }) {
  return <span className={`inline-block h-2 w-2 rounded-full ${online ? 'bg-accent' : 'bg-danger'}`} aria-label={online ? 'online' : 'offline'} />;
}

export function Toast({ message }: { message: string | null }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 top-16 z-50 flex justify-center">
      <AnimatePresence>
        {message && (
          <motion.div
            key={message}
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="rounded-md border border-line bg-ink-900 px-4 py-2 text-sm text-white shadow-lg"
          >
            {message}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Show a message for a few seconds. */
export function useToast(): [string | null, (msg: string) => void] {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (!msg) return;
    const id = window.setTimeout(() => setMsg(null), 2500);
    return () => window.clearTimeout(id);
  }, [msg]);
  return [msg, setMsg];
}

export function SoundToggle() {
  const { t } = useI18n();
  const [muted, setM] = useState(isMuted());
  return (
    <button
      className="btn-icon"
      title={muted ? t('ui.unmute') : t('ui.mute')}
      aria-label={muted ? t('ui.unmute') : t('ui.mute')}
      onClick={() => {
        setMuted(!muted);
        setM(!muted);
      }}
    >
      {muted ? <IconMute /> : <IconSound />}
    </button>
  );
}

export function LangToggle() {
  const { t, toggleLang } = useI18n();
  return (
    <button className="btn-icon text-xs font-semibold" onClick={toggleLang}>
      {t('ui.language')}
    </button>
  );
}
