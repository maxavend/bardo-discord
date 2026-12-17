// Puerta de versión mínima: /api/app/version → minMobileVersion.
export function compareVersions(a: string, b: string): number {
  const parse = (value: string) => String(value || '0').split(/[.+-]/).slice(0, 3).map(part => Number.parseInt(part, 10) || 0);
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i += 1) {
    const diff = (x[i] || 0) - (y[i] || 0);
    if (diff) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function needsUpdate(current: string, minimum: string | null | undefined) {
  return Boolean(minimum) && compareVersions(current, minimum!) < 0;
}
