import {
  LANGUAGES,
  LANGUAGE_NAMES,
  SITE_LANGUAGE_KEY,
  applyTranslations,
  createTranslator,
  normalizeLanguagePreference,
  resolveLanguage,
  normalizeSiteLanguage,
  setSiteLanguagePreference,
  type Translate,
} from '../../../src/i18n';
import { dictionaries } from './messages';

function getSiteLanguagePreference() {
  let saved: string | null = null;
  try { saved = localStorage.getItem(SITE_LANGUAGE_KEY); } catch { /* Private browsing. */ }
  return resolveLanguage(normalizeLanguagePreference(saved));
}

export let language = getSiteLanguagePreference();
let translate = createTranslator(language, dictionaries);
export const t: Translate = (id, values) => translate(id, values);

export function initSiteLanguage(render: () => void) {
  const select = document.querySelector<HTMLSelectElement>('#site-language')!;
  select.replaceChildren(...LANGUAGES.map((locale) => {
    const option = new Option(LANGUAGE_NAMES[locale], locale);
    option.lang = locale;
    return option;
  }));

  function apply(preference = getSiteLanguagePreference()) {
    language = preference;
    translate = createTranslator(language, dictionaries);
    document.documentElement.lang = language;
    select.setAttribute('aria-label', t('language'));
    select.value = language;
    applyTranslations(document, t);
    render();
  }

  select.addEventListener('change', () => {
    const selected = normalizeSiteLanguage(select.value);
    setSiteLanguagePreference(selected);
    apply(selected);
  });
  window.addEventListener('storage', (event) => {
    if (event.key !== SITE_LANGUAGE_KEY && event.key !== null) return;
    apply();
  });
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    apply();
  });
  apply();
}
