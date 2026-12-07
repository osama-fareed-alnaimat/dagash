/**
 * A room: shows connection problems, the lobby, or the game table.
 */
import { useEffect, useRef } from 'react';
import { useI18n } from '../i18n';
import type { GameClient } from '../net/client';
import { Toast, useClientSnapshot, useToast } from './common';
import Lobby from './Lobby';
import { playIntroOnce, stopIntro } from './sound';
import Table from './Table';

interface Props {
  client: GameClient;
  onExit: () => void;
}

export default function Room({ client, onExit }: Props) {
  const { t } = useI18n();
  const snap = useClientSnapshot(client);
  const [toast, showToast] = useToast();

  useEffect(() => client.onActionError((key) => showToast(t(key))), [client, t, showToast]);

  // Background recording: play it once each time a game starts (lobby → first round).
  const phase = snap.view?.phase;
  const lastPhase = useRef(phase);
  useEffect(() => {
    if (lastPhase.current === 'LOBBY' && phase && phase !== 'LOBBY') playIntroOnce();
    lastPhase.current = phase;
  }, [phase]);
  useEffect(() => stopIntro, []);

  const leave = () => {
    const question = client.isHost && !client.isLocal ? t('game.hostConfirmLeave') : t('game.confirmLeave');
    if (!window.confirm(question)) return;
    client.leave();
    onExit();
  };

  // ---- fatal states
  if (snap.status === 'error' || snap.status === 'rejected' || snap.status === 'kicked' || snap.status === 'hostLeft') {
    const title =
      snap.status === 'hostLeft' ? t('conn.hostLeft') : snap.status === 'kicked' ? t('conn.kicked') : snap.status === 'rejected' ? t('conn.rejected') : t('conn.error');
    return (
      <div className="flex min-h-full items-center justify-center p-6">
        <div className="panel flex w-full max-w-sm flex-col gap-4 p-6 text-center">
          <h2 className="text-xl font-bold">{title}</h2>
          {snap.error && <p className="text-gray-200">{t(snap.error)}</p>}
          {snap.status === 'error' && <p className="text-sm text-muted">{t('err.webrtcHint')}</p>}
          {snap.status === 'error' && (
            <button className="btn-primary" onClick={() => client.retry()}>
              {t('conn.retry')}
            </button>
          )}
          <button
            className="btn-ghost"
            onClick={() => {
              if (snap.status === 'error') client.leave();
              onExit();
            }}
          >
            {t('conn.home')}
          </button>
        </div>
      </div>
    );
  }

  // ---- still connecting
  if (!snap.view) {
    return (
      <div className="flex min-h-full flex-col items-center justify-center gap-4 p-6 text-center">
        <div className="h-12 w-12 animate-spin rounded-full border-4 border-line border-t-accent" />
        <p className="text-lg">{t('conn.connecting')}</p>
        <p className="font-mono tracking-widest text-muted" dir="ltr">
          {client.code}
        </p>
        <button className="btn-ghost mt-4" onClick={() => (client.leave(), onExit())}>
          {t('conn.home')}
        </button>
      </div>
    );
  }

  return (
    <>
      {snap.status === 'reconnecting' && (
        <div className="fixed inset-x-0 top-0 z-50 bg-danger py-1.5 text-center text-sm font-bold shadow">{t('conn.reconnecting')}</div>
      )}
      {client.isHost && snap.status === 'connecting' && (
        <div className="fixed inset-x-0 top-0 z-50 bg-ink-600 py-1.5 text-center text-sm">{t('lobby.connecting')}</div>
      )}
      {snap.view.phase === 'LOBBY' ? (
        <Lobby client={client} snap={snap} onLeave={leave} />
      ) : (
        <Table client={client} snap={snap} onLeave={leave} />
      )}
      <Toast message={toast} />
    </>
  );
}
