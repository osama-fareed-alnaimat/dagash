/**
 * Tiny i18n: Arabic (default, RTL) and English. All UI text lives in
 * ar.json / en.json. `t('key', { a: 'x' })` replaces {a} placeholders.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import ar from './ar.json';
import en from './en.json';

export type Lang = 'ar' | 'en';
type Dict = Record<string, string>;
const DICTS: Record<Lang, Dict> = { ar, en };
const LANG_KEY = 'dagash.lang';

export type TFunction = (key: string, params?: Record<string, string | number>) => string;

function translate(lang: Lang, key: string, params?: Record<string, string | number>): string {
  const raw = DICTS[lang][key] ?? DICTS.en[key] ?? key;
  if (!params) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, name: string) => (name in params ? String(params[name]) : `{${name}}`));
}

interface I18nValue {
  lang: Lang;
  dir: 'rtl' | 'ltr';
  t: TFunction;
  toggleLang: () => void;
}

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'ar'));
  const dir = lang === 'ar' ? 'rtl' : 'ltr';

  useEffect(() => {
    localStorage.setItem(LANG_KEY, lang);
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
    document.title = lang === 'ar' ? 'داقش · Dagash' : 'Dagash · داقش';
  }, [lang, dir]);

  const t = useCallback<TFunction>((key, params) => translate(lang, key, params), [lang]);
  const toggleLang = useCallback(() => setLang((l) => (l === 'ar' ? 'en' : 'ar')), []);
  const value = useMemo(() => ({ lang, dir, t, toggleLang }) satisfies I18nValue, [lang, dir, t, toggleLang]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const v = useContext(I18nContext);
  if (!v) throw new Error('useI18n must be used inside <I18nProvider>');
  return v;
}
