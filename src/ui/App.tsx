/**
 * Top-level screen switcher: Home, How to play, and the Room
 * (lobby / table). Also resumes a room after a page refresh.
 */
import { useCallback, useState } from 'react';
import { DEFAULT_CONFIG } from '../engine/config';
import type { GameClient } from '../net/client';
import { activeGuestRoom, GuestClient } from '../net/guest';
import { clearHostSession, HostClient, loadHostSession } from '../net/host';
import { isValidRoomCode, makeRoomCode, normalizeRoomCode, randomId } from '../net/protocol';
import Home from './Home';
import HowTo from './HowTo';
import Room from './Room';

import { NAME_KEY } from './common';
const HOST_ID_KEY = 'dagash.hostPlayerId';

type Screen = { name: 'home' } | { name: 'howto' } | { name: 'room'; client: GameClient & { destroy(): void } };

function codeFromHash(): string {
  return normalizeRoomCode(window.location.hash.replace('#', ''));
}

function setHash(code: string | null): void {
  const url = window.location.pathname + window.location.search + (code ? `#${code}` : '');
  window.history.replaceState(null, '', url);
}

function hostPlayerId(): string {
  let id = localStorage.getItem(HOST_ID_KEY);
  if (!id) {
    id = randomId();
    localStorage.setItem(HOST_ID_KEY, id);
  }
  return id;
}

/** Marks the tab that hosts a room, so other tabs of the same browser don't take over. */
const HOST_TAB_KEY = 'dagash.hostTab';

function resumeHost(): Screen | null {
  const saved = loadHostSession();
  if (!saved) return null;
  sessionStorage.setItem(HOST_TAB_KEY, saved.code);
  setHash(saved.code);
  const name = localStorage.getItem(NAME_KEY) ?? '';
  return { name: 'room', client: new HostClient({ code: saved.code, hostId: saved.hostId, name, network: true, restore: saved }) };
}

/** On page load: rejoin the room this tab was in (host or guest), if any. */
function initialScreen(): Screen {
  const hash = codeFromHash();
  const name = localStorage.getItem(NAME_KEY) ?? '';
  // Host refreshed the page (same tab): restore the saved game with the same room code.
  const saved = loadHostSession();
  if (saved && sessionStorage.getItem(HOST_TAB_KEY) === saved.code && (!hash || hash === saved.code)) {
    return resumeHost()!;
  }
  if (hash && isValidRoomCode(hash) && activeGuestRoom() === hash && name) {
    return { name: 'room', client: new GuestClient(hash, name) };
  }
  return { name: 'home' };
}

export default function App() {
  const [screen, setScreen] = useState<Screen>(initialScreen);

  const createRoom = useCallback((name: string) => {
    clearHostSession();
    const code = makeRoomCode();
    sessionStorage.setItem(HOST_TAB_KEY, code);
    setHash(code);
    const client = new HostClient({ code, hostId: hostPlayerId(), name, network: true, config: DEFAULT_CONFIG });
    setScreen({ name: 'room', client });
  }, []);

  const joinRoom = useCallback((name: string, code: string) => {
    setHash(code);
    setScreen({ name: 'room', client: new GuestClient(code, name) });
  }, []);

  /** Debug mode: offline table with bots. */
  const startDebug = useCallback((name: string, watchOnly: boolean) => {
    const client = new HostClient({
      code: 'DEBUG0',
      hostId: 'me' + randomId().slice(0, 8),
      name: watchOnly ? 'Bot 1' : name,
      network: false,
      hostIsBot: watchOnly,
    });
    const bots = ['سالم', 'Nora', 'فهد', 'Omar', 'ليلى'];
    for (const b of bots.slice(0, 4)) client.addBot(b);
    setScreen({ name: 'room', client });
  }, []);

  const exitRoom = useCallback(() => {
    setScreen((s) => {
      if (s.name === 'room') s.client.destroy();
      return { name: 'home' };
    });
    setHash(null);
  }, []);

  if (screen.name === 'howto') return <HowTo onBack={() => setScreen({ name: 'home' })} />;
  if (screen.name === 'room') return <Room key={screen.client.code} client={screen.client} onExit={exitRoom} />;
  return (
    <Home
      initialCode={codeFromHash()}
      onCreate={createRoom}
      onJoin={joinRoom}
      onDebug={startDebug}
      onHowTo={() => setScreen({ name: 'howto' })}
      resumeCode={loadHostSession()?.code ?? null}
      onResume={() => {
        const s = resumeHost();
        if (s) setScreen(s);
      }}
    />
  );
}
