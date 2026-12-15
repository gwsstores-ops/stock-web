/**
 * GTP and HTP tex screws are black - the stock list writes their size as eg
 * 12 X 25 (BLACK). An item starting GTP or with HTP anywhere in it (eg
 * GCPSTHTP60) counts. Used by Container Labels, Bulk Add Stock and Add Line
 * so a size typed or read without it still matches the catalog.
 */
const isBlackItem = (item: string) => /^GTP/i.test(item) || /HTP/i.test(item);

export const blackSize = (item: string | null | undefined, size: string) =>
  isBlackItem(item?.trim() ?? "") && size.trim() && !/\(BLACK\)/i.test(size)
    ? `${size.trim()} (BLACK)`
    : size;
