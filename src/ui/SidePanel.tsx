/** Game log + text chat + quick emoji reactions. */
import { useEffect, useRef, useState } from 'react';
import type { GameView } from '../engine/types';
import { useI18n } from '../i18n';
import type { GameClient } from '../net/client';
import { MAX_CHAT_LENGTH, REACTIONS, type ChatMessage } from '../net/protocol';
import { AVATAR_COLORS, fmt } from './common';
import { playSound } from './sound';

interface Props {
  client: GameClient;
  view: GameView;
  chat: ChatMessage[];
  tab: 'log' | 'chat';
  onTab: (tab: 'log' | 'chat') => void;
  /** Called after an emoji is sent (the mobile sheet closes so the emoji is visible on the table). */
  onReact?: () => void;
}

export default function SidePanel({ client, view, chat, tab, onTab, onReact }: Props) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const colorOf = (id: string) => AVATAR_COLORS[(view.players.find((p) => p.id === id)?.color ?? 0) % AVATAR_COLORS.length];

  // Keep the newest entry visible.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [tab, chat.length, view.log.length]);

  const send = () => {
    const msg = text.trim();
    if (!msg) return;
    client.sendChat(msg);
    setText('');
    onTab('chat'); // show the conversation the message went to
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex gap-1 p-1">
        {(['log', 'chat'] as const).map((k) => (
          <button
            key={k}
            className={`flex-1 rounded-md py-2 text-sm font-bold ${tab === k ? 'bg-ink-600 text-white' : 'text-muted'}`}
            onClick={() => onTab(k)}
          >
            {k === 'log' ? t('chat.tabLog') : t('chat.tabChat')}
          </button>
        ))}
      </div>

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-2 text-sm">
        {tab === 'log' ? (
          <ul className="flex flex-col gap-1">
            {view.log.map((e) => (
              <li key={e.id} className="text-gray-200">
                <span className="text-muted">•</span> {t(e.key, formatParams(e.params))}
              </li>
            ))}
          </ul>
        ) : chat.length === 0 ? (
          <p className="text-center text-muted">{t('chat.empty')}</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {chat.map((m) => (
              <li key={m.id} className="break-words">
                <span className="font-bold" style={{ color: colorOf(m.playerId) }}>
                  {m.name}:
                </span>{' '}
                <span dir="auto">{m.text}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap justify-center gap-1 border-t border-line px-2 pt-2">
        {REACTIONS.map((emoji) => (
          <button
            key={emoji}
            className="rounded-lg px-1.5 py-0.5 text-xl transition hover:scale-125 hover:bg-ink-600 active:scale-90"
            onClick={() => {
              playSound('pop');
              client.sendReaction(emoji);
              onReact?.();
            }}
            aria-label={emoji}
          >
            {emoji}
          </button>
        ))}
      </div>
      <form
        className="flex gap-2 p-2"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input
          className="input !py-2 !text-sm"
          value={text}
          maxLength={MAX_CHAT_LENGTH}
          placeholder={t('chat.placeholder')}
          onChange={(e) => setText(e.target.value)}
          onFocus={() => onTab('chat')}
          dir="auto"
        />
        <button className="btn-primary !px-3 !py-2 text-sm" type="submit">
          {t('chat.send')}
        </button>
      </form>
    </div>
  );
}

/** Show chip amounts in the log as "5,000". */
function formatParams(params: Record<string, string | number>): Record<string, string | number> {
  return Object.fromEntries(Object.entries(params).map(([k, v]) => [k, typeof v === 'number' ? fmt(v) : v]));
}
