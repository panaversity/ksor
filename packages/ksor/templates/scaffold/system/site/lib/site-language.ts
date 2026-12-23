import type { Language } from "../record/language";

/**
 * The language of the site's own words: its buttons, labels and notices.
 *
 * Put back on a control that sits inside an author's text, which carries the
 * language the record gives it. Otherwise an Urdu page would set "Open on its
 * own" right to left and have a screen reader say it in Urdu.
 */
export const SITE_LANGUAGE: Language = { lang: "en", dir: "ltr" };
