export const LANGUAGES = ['zh-CN', 'en', 'ko', 'ja'] as const;
export type Language = typeof LANGUAGES[number];
export type LanguagePreference = Language | 'system';

export const LANGUAGE_NAMES: Record<Language, string> = {
  'zh-CN': '简体中文',
  en: 'English',
  ko: '한국어',
  ja: '日本語',
};

export const SITE_LANGUAGE_KEY = 'taenggeu.locale';

export function normalizeLanguagePreference(value: unknown): LanguagePreference {
  return LANGUAGES.find((language) => language === value) ?? 'system';
}

export function resolveLanguage(
  preference: LanguagePreference,
  preferredLocales: readonly string[] = navigator.languages,
): Language {
  if (preference !== 'system') return preference;

  for (const locale of preferredLocales) {
    const base = locale.trim().toLowerCase().split(/[-_]/, 1)[0];
    if (base === 'zh') return 'zh-CN';
    if (base === 'en' || base === 'ko' || base === 'ja') return base;
  }
  return 'zh-CN';
}

export function normalizeSiteLanguage(value: unknown): Language {
  const preference = normalizeLanguagePreference(value);
  return preference === 'system' ? 'zh-CN' : preference;
}

export function getSiteLanguagePreference(): Language {
  try {
    return normalizeSiteLanguage(localStorage.getItem(SITE_LANGUAGE_KEY));
  } catch {
    return 'zh-CN';
  }
}

export function setSiteLanguagePreference(preference: Language): void {
  try {
    localStorage.setItem(SITE_LANGUAGE_KEY, preference);
  } catch {
    // The current page can still apply the language if storage is unavailable.
  }
}

type Variables = Record<string, string | number>;
export type Translate = (id: string, values?: Variables) => string;

export function createTranslator(
  language: Language,
  dictionaries: Record<Language, Readonly<Record<string, string>>>,
): Translate {
  return (id, values) => (dictionaries[language][id] ?? dictionaries['zh-CN'][id] ?? id)
    .replace(/\{([\w]+)\}/g, (token, key: string) => String(values?.[key] ?? token));
}

const TRANSLATABLE_ATTRIBUTES = ['title', 'aria-label', 'placeholder', 'alt', 'content'] as const;

export function applyTranslations(root: ParentNode, translate: Translate): void {
  for (const element of root.querySelectorAll('[data-i18n]')) {
    element.textContent = translate(element.getAttribute('data-i18n')!);
  }
  for (const attribute of TRANSLATABLE_ATTRIBUTES) {
    const marker = `data-i18n-${attribute}`;
    for (const element of root.querySelectorAll(`[${marker}]`)) {
      element.setAttribute(attribute, translate(element.getAttribute(marker)!));
    }
  }
}
