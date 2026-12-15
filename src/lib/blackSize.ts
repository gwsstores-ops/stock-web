/**
 * GTP tex screws are black - the stock list writes their size as eg
 * 12 X 25 (BLACK). Used by Container Labels, Bulk Add Stock and Add Line so a
 * size typed or read without it still matches the catalog.
 */
export const blackSize = (item: string | null | undefined, size: string) =>
  /^GTP/i.test(item?.trim() ?? "") && size.trim() && !/\(BLACK\)/i.test(size)
    ? `${size.trim()} (BLACK)`
    : size;
