/** Ennyi hír fér el a főoldal hírek szekciójában. */
export const HOME_NEWS_COUNT = 4;

/**
 * A főoldalon megjelenő hírek: előbb a kiemeltek (dátum szerint, a legfrissebb
 * elöl), a maradék helyen a legfrissebb nem kiemelt hírek. A bemenet már dátum
 * szerint csökkenő sorrendben jön (lásd readNews), ezt a sorrendet megtartjuk.
 * Az angol oldal a már szűrt (lefordított) listát adja ide, így egy le nem
 * fordított kiemelt hír helyére a legfrissebb lefordított kerül.
 */
export function homeNews<T extends { featured?: boolean }>(news: T[], count = HOME_NEWS_COUNT): T[] {
  const featured = news.filter((n) => n.featured);
  const rest = news.filter((n) => !n.featured);
  return [...featured, ...rest].slice(0, count);
}
