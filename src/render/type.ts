import type { Matchup } from '../domain/effectiveness.js';
import { titleCase } from '../util.js';
import type { Palette } from './colors.js';
import { generationLabel, renderMatchups, type PokedexView } from './output.js';

export interface TypeView {
  types: string[];
  game: PokedexView['game'];
  offense: { type: string; matchups: Matchup[] }[];
  defense: Matchup[];
}

export function renderType(view: TypeView, c: Palette): string {
  const lines: string[] = [];

  lines.push(view.types.map((type) => c.bold(c.type(type))).join(c.dim(' / ')));
  lines.push(c.dim(`${view.game.label} · ${generationLabel(view.game.generation)}`));

  for (const { type, matchups } of view.offense) {
    lines.push('', c.heading(`${titleCase(type)} attacking`));
    lines.push(...renderMatchups(matchups, c, 'Hits every type for normal damage.', true));
  }

  lines.push('', c.heading(`Defending as ${view.types.join('/')}`));
  lines.push(...renderMatchups(view.defense, c, 'Every type deals normal damage.'));

  return ['', ...lines, ''].join('\n');
}
