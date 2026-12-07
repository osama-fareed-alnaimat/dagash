/** Lobby: seats, ready toggles, invite link, settings, start. */
import { useState } from 'react';
import { useI18n } from '../i18n';
import type { ClientSnapshot, GameClient } from '../net/client';
import type { HostClient } from '../net/host';
import { Avatar, Chips, ConnDot, LangToggle, SoundToggle } from './common';
import { IconCheck, IconExit, IconLink, IconSettings, IconShare } from './icons';
import SettingsPanel from './SettingsPanel';
import { playSound } from './sound';

interface Props {
  client: GameClient;
  snap: ClientSnapshot;
  onLeave: () => void;
}

export function roomLink(code: string): string {
  return `${window.location.origin}${window.location.pathname}#${code}`;
}

export default function Lobby({ client, snap, onLeave }: Props) {
  const { t } = useI18n();
  const view = snap.view!;
  const [copied, setCopied] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const me = view.players.find((p) => p.id === view.you);
  const link = roomLink(client.code);
  const seats = Array.from({ length: view.config.maxPlayers }, (_, i) => view.players.find((p) => p.seat === i));
  const spectators = view.players.filter((p) => p.seat === null);
  const readyCount = view.players.filter((p) => p.seat !== null && p.ready).length;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      window.prompt(t('lobby.copyLink'), link);
    }
    setCopied(true);
    playSound('pop');
    window.setTimeout(() => setCopied(false), 1800);
  };

  const whatsapp = `https://wa.me/?text=${encodeURIComponent(t('lobby.shareText', { link }))}`;

  return (
    <div className="mx-auto flex min-h-full max-w-md flex-col gap-4 px-4 pb-8 pt-3">
      <header className="flex items-center gap-1.5">
        <button className="btn-icon" onClick={onLeave} aria-label={t('lobby.leave')} title={t('lobby.leave')}>
          <IconExit />
        </button>
        <h1 className="flex-1 text-center text-lg font-semibold">{t('lobby.title')}</h1>
        <SoundToggle />
        <LangToggle />
      </header>

      {client.isLocal ? (
        <div className="rounded-md border border-line bg-ink-700 p-2 text-center text-xs text-muted">{t('ui.debugBadge')}</div>
      ) : (
        <section className="panel flex flex-col items-center gap-3 p-4">
          <span className="text-xs text-muted">{t('lobby.code')}</span>
          <span className="font-mono text-3xl font-bold tracking-[0.25em]" dir="ltr">
            {client.code}
          </span>
          <div className="grid w-full grid-cols-2 gap-2">
            <button className="btn-dark" onClick={copy}>
              {copied ? <IconCheck /> : <IconLink />}
              {copied ? t('lobby.copied') : t('lobby.copyLink')}
            </button>
            <a className="btn-primary" href={whatsapp} target="_blank" rel="noreferrer">
              <IconShare />
              {t('lobby.whatsapp')}
            </a>
          </div>
        </section>
      )}

      <section className="panel divide-y divide-line">
        {seats.map((p, i) => (
          <div key={p?.id ?? `empty-${i}`} className={`flex items-center gap-3 px-3 py-2.5 ${p?.id === view.you ? 'bg-ink-600/50' : ''}`}>
            {p ? (
              <>
                <Avatar name={p.name} color={p.color} size={36} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="flex items-center gap-2">
                    <ConnDot online={p.connected} />
                    <span className="truncate text-sm font-semibold">{p.name}</span>
                    {p.id === view.you && <span className="text-xs text-muted">({t('lobby.you')})</span>}
                    {p.isBot && <span className="text-xs text-muted">bot</span>}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted">
                    {p.id === view.hostId && <span className="text-gold">{t('lobby.host')}</span>}
                    <Chips amount={p.chips} />
                  </div>
                </div>
                <span className={`rounded px-2 py-0.5 text-xs font-semibold ${p.ready ? 'bg-accent/20 text-accent' : 'bg-ink-600 text-muted'}`}>
                  {p.ready ? t('lobby.ready') : t('lobby.notReady')}
                </span>
                {view.allowed.kick.includes(p.id) && (
                  <button className="btn-ghost !px-2 !py-1 text-xs hover:!bg-danger" onClick={() => client.sendAction({ type: 'KICK', targetId: p.id })}>
                    {t('lobby.kick')}
                  </button>
                )}
              </>
            ) : (
              <span className="flex-1 py-1.5 text-center text-sm text-muted/60">{t('lobby.emptySeat')}</span>
            )}
          </div>
        ))}
      </section>
      {spectators.length > 0 && (
        <p className="text-xs text-muted">
          {t('lobby.spectators')}: {spectators.map((p) => p.name).join('، ')}
        </p>
      )}

      {client.isLocal && client.isHost && seats.some((s) => !s) && (
        <button className="btn-dark" onClick={() => (client as HostClient).addBot('Bot ' + (view.players.length + 1))}>
          {t('lobby.addBot')}
        </button>
      )}

      <div className="flex flex-col gap-2">
        {me && me.seat !== null && view.allowed.ready && me.id !== view.hostId && (
          <button
            className={me.ready ? 'btn-dark py-3' : 'btn-primary py-3'}
            onClick={() => {
              playSound('click');
              client.sendAction({ type: 'READY', ready: !me.ready });
            }}
          >
            {me.ready ? t('lobby.cancelReady') : t('lobby.iAmReady')}
          </button>
        )}
        {client.isHost ? (
          <>
            <button className="btn-primary py-3 text-base" disabled={!view.allowed.start} onClick={() => client.sendAction({ type: 'START' })}>
              {t('lobby.start')}
            </button>
            {!view.allowed.start && (
              <p className="text-center text-xs text-muted">
                {t('lobby.needReady', { n: view.config.minPlayers })} ({readyCount}/{view.config.minPlayers})
              </p>
            )}
          </>
        ) : (
          <p className="text-center text-sm text-muted">{t('lobby.waitHost')}</p>
        )}
      </div>

      <button className="btn-ghost" onClick={() => setShowSettings((s) => !s)}>
        <IconSettings />
        {t('lobby.settings')}
      </button>
      {showSettings && <SettingsPanel client={client} config={view.config} editable={view.allowed.editConfig} />}
    </div>
  );
}
