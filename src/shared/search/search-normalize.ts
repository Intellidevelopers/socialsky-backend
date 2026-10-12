export const normalizeSearchText = (value: string | null | undefined) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');

export const normalizeSearchToken = (value: string | null | undefined) =>
  normalizeSearchText(value)
    .replace(/^#/, '')
    .replace(/[^a-z0-9_ ]/g, '')
    .trim();

export const buildPrefixRange = (value: string) => {
  const normalized = normalizeSearchToken(value);
  if (!normalized) return null;

  return {
    $gte: normalized,
    $lt: `${normalized}\uffff`,
  };
};
