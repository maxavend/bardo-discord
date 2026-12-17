// global.css (Uniwind) y src/theme/palette.ts deben tener los mismos colores.
import { readFileSync } from 'fs';
import { join } from 'path';

import { palettes } from '@/theme/tokens';
import { duration, cssEasing } from '@/theme/motion-tokens';

const css = readFileSync(join(__dirname, '../../src/global.css'), 'utf8');

function block(variant: 'dark' | 'light') {
  const start = css.indexOf(`@variant ${variant}`);
  const open = css.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    if (css[i] === '}' && --depth === 0) return css.slice(open + 1, i);
  }
  throw new Error(`Sin bloque ${variant}`);
}

const camel = (name: string) => name.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());

describe('tokens', () => {
  for (const variant of ['dark', 'light'] as const) {
    it(`global.css @variant ${variant} coincide con palettes.${variant}`, () => {
      const vars = [...block(variant).matchAll(/--color-([\w-]+):\s*([^;]+);/g)];
      expect(vars.length).toBeGreaterThan(60);
      for (const [, name, value] of vars) {
        expect([name, (palettes[variant] as unknown as Record<string, string>)[camel(name)]]).toEqual([name, value.trim()]);
      }
    });
  }

  it('el tema oscuro es el de Bardo (fondo #16151C, primario #C084FC)', () => {
    expect(palettes.dark.background).toBe('#16151C');
    expect(palettes.dark.primary).toBe('#C084FC');
  });

  it('los tiempos y curvas son los de la web', () => {
    expect(Object.values(duration).sort((a, b) => a - b)).toEqual([40, 80, 150, 250, 350, 400, 500]);
    expect(cssEasing.smoothOut).toBe('cubic-bezier(0.22, 1, 0.36, 1)');
    expect(cssEasing.bounce).toBe('cubic-bezier(0.34, 1.36, 0.64, 1)');
  });
});
