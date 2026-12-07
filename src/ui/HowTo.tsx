/** "How to play" screen — text comes from the i18n files. */
import { useI18n } from '../i18n';
import { LangToggle } from './common';

const SECTIONS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'];

export default function HowTo({ onBack }: { onBack: () => void }) {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-2xl px-5 pb-10 pt-4">
      <div className="flex items-center justify-between gap-2">
        <button className="btn-dark" onClick={onBack}>
          {t('ui.back')}
        </button>
        <LangToggle />
      </div>
      <h1 className="mt-4 text-2xl font-bold">{t('howto.title')}</h1>
      <ol className="mt-6 flex flex-col gap-4">
        {SECTIONS.map((s, i) => (
          <li key={s} className="panel p-4">
            <h2 className="flex items-center gap-3 text-lg font-bold">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink-600 text-sm">{i + 1}</span>
              {t(`howto.${s}.title`)}
            </h2>
            <p className="mt-2 leading-relaxed text-gray-200">{t(`howto.${s}.body`)}</p>
          </li>
        ))}
      </ol>
      <button className="btn-primary mt-6 w-full" onClick={onBack}>
        {t('ui.back')}
      </button>
    </div>
  );
}
