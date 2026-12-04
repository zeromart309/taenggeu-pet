import {
  LANGUAGES,
  LANGUAGE_NAMES,
  SITE_LANGUAGE_KEY,
  applyTranslations,
  createTranslator,
  getSiteLanguagePreference,
  normalizeLanguagePreference,
  resolveLanguage,
  setSiteLanguagePreference,
  type Translate,
} from '../../../src/i18n';
import { dictionaries } from './messages';

export let language = resolveLanguage(getSiteLanguagePreference());
let translate = createTranslator(language, dictionaries);
export const t: Translate = (id, values) => translate(id, values);

export function initSiteLanguage(render: () => void) {
  const select = document.querySelector<HTMLSelectElement>('#site-language')!;
  let preference = getSiteLanguagePreference();
  const system = new Option('', 'system');
  select.replaceChildren(system, ...LANGUAGES.map((locale) => {
    const option = new Option(LANGUAGE_NAMES[locale], locale);
    option.lang = locale;
    return option;
  }));

  function apply() {
    language = resolveLanguage(preference);
    translate = createTranslator(language, dictionaries);
    document.documentElement.lang = language;
    select.setAttribute('aria-label', t('language'));
    system.textContent = t('system');
    select.value = preference;
    applyTranslations(document, t);
    render();
  }

  select.addEventListener('change', () => {
    preference = normalizeLanguagePreference(select.value);
    setSiteLanguagePreference(preference);
    apply();
  });
  window.addEventListener('languagechange', () => {
    if (preference === 'system') apply();
  });
  window.addEventListener('storage', (event) => {
    if (event.key !== SITE_LANGUAGE_KEY && event.key !== null) return;
    preference = getSiteLanguagePreference();
    apply();
  });
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    preference = getSiteLanguagePreference();
    apply();
  });
  apply();
}
