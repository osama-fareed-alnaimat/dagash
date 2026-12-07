/** Home screen: nickname, create room, join room, how to play, debug mode. */
import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { isValidRoomCode, normalizeRoomCode } from '../net/protocol';
import CardView from './CardView';
import { LangToggle, NAME_KEY, SoundToggle } from './common';
import { playSound, startHomeMusic, stopHomeMusic } from './sound';

interface Props {
  initialCode: string;
  onCreate: (name: string) => void;
  onJoin: (name: string, code: string) => void;
  onDebug: (name: string, watchOnly: boolean) => void;
  onHowTo: () => void;
  /** Code of a room this browser was hosting (can be resumed), or null. */
  resumeCode: string | null;
  onResume: () => void;
}

export default function Home({ initialCode, onCreate, onJoin, onDebug, onHowTo, resumeCode, onResume }: Props) {
  const { t } = useI18n();
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) ?? '');
  const [code, setCode] = useState(initialCode);
  const [showJoin, setShowJoin] = useState(isValidRoomCode(initialCode));
  const [error, setError] = useState<string | null>(null);
  const invited = isValidRoomCode(initialCode);

  // Background music while the home page is open.
  useEffect(() => {
    startHomeMusic();
    return stopHomeMusic;
  }, []);

  const checkName = (): string | null => {
    const n = name.trim();
    if (!n) {
      setError(t('home.needName'));
      return null;
    }
    localStorage.setItem(NAME_KEY, n);
    playSound('click');
    return n;
  };

  const join = () => {
    const n = checkName();
    if (!n) return;
    const c = normalizeRoomCode(code);
    if (!isValidRoomCode(c)) {
      setError(t('home.badCode'));
      return;
    }
    onJoin(n, c);
  };

  return (
    <div className="mx-auto flex min-h-full max-w-sm flex-col px-5 pb-8 pt-4">
      <div className="flex justify-end gap-1.5">
        <SoundToggle />
        <LangToggle />
      </div>

      <div className="mt-10 flex flex-col items-center text-center">
        <div className="flex gap-1.5" dir="ltr">
          <CardView card={{ rank: 14, suit: 'S' }} size="md" tilt={-6} />
          <CardView card={{ rank: 13, suit: 'H' }} size="md" tilt={6} dealDelay={0.08} />
        </div>
        <h1 className="mt-5 text-4xl font-bold tracking-tight">{t('app.title')}</h1>
        <p className="mt-1 text-sm text-muted">{t('app.subtitle')}</p>
      </div>

      <div className="panel mt-8 flex flex-col gap-3 p-4">
        {invited && <div className="rounded-md bg-ink-600 p-2.5 text-center text-sm">{t('home.invited', { code: initialCode })}</div>}
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-muted">{t('home.nickname')}</span>
          <input
            className="input"
            value={name}
            maxLength={16}
            placeholder={t('home.nicknamePlaceholder')}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => e.key === 'Enter' && showJoin && join()}
            autoFocus
          />
        </label>

        {showJoin ? (
          <>
            <label className="flex flex-col gap-1.5">
              <span className="text-xs text-muted">{t('home.roomCode')}</span>
              <input
                className="input text-center font-mono tracking-[0.3em] uppercase"
                dir="ltr"
                value={code}
                maxLength={30}
                placeholder={t('home.codePlaceholder')}
                onChange={(e) => {
                  setCode(normalizeRoomCode(e.target.value));
                  setError(null);
                }}
                onKeyDown={(e) => e.key === 'Enter' && join()}
              />
            </label>
            <button className="btn-primary py-3" onClick={join}>
              {isValidRoomCode(code) ? t('home.joinCode', { code }) : t('home.join')}
            </button>
            {!invited && (
              <button className="btn-ghost" onClick={() => setShowJoin(false)}>
                {t('ui.back')}
              </button>
            )}
          </>
        ) : (
          <>
            <button
              className="btn-primary py-3"
              onClick={() => {
                const n = checkName();
                if (n) onCreate(n);
              }}
            >
              {t('home.create')}
            </button>
            <button className="btn-dark py-3" onClick={() => setShowJoin(true)}>
              {t('home.join')}
            </button>
          </>
        )}
        {error && <p className="text-center text-sm text-red-400">{error}</p>}
      </div>

      {resumeCode && (
        <button className="btn-dark mt-3 border border-line" onClick={onResume}>
          {t('home.resume', { code: resumeCode })}
        </button>
      )}

      <button className="btn-ghost mt-3" onClick={onHowTo}>
        {t('home.howTo')}
      </button>
      <p className="mt-1 text-center text-xs text-muted">{t('home.noServer')}</p>

      <div className="mt-auto flex flex-col gap-1 border-t border-line pt-4">
        <button
          className="btn-ghost text-xs"
          onClick={() => {
            const n = checkName();
            if (n) onDebug(n, false);
          }}
        >
          {t('home.debug')}
        </button>
        <button className="btn-ghost text-xs" onClick={() => onDebug(name.trim() || 'Bot', true)}>
          {t('home.debugWatch')}
        </button>
      </div>
    </div>
  );
}
