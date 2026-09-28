import type { LocationAreaEntry, LocationPokemon } from '../domain/locations.js';
import type { Palette } from './colors.js';
import { formatMethods, formatVersions, generationLabel, visibleWidth, wrap, type PokedexView } from './output.js';

const ICON_GAP = '  ';

export interface LocationView {
  slug: string;
  name: string;
  region: string | null;
  game: PokedexView['game'];
  areas: LocationAreaEntry[];
}

/** Name and methods beside the icon, vertically centered on it. */
function renderWithIcon(entry: LocationPokemon, text: string, icon: string[], iconWidth: number, columns: number, c: Palette): string[] {
  const textWidth = columns - 2 - iconWidth - ICON_GAP.length;
  const lines = [c.bold(entry.name), ...wrap(text, textWidth)];
  const height = Math.max(icon.length, lines.length);
  const start = Math.floor((height - lines.length) / 2);
  const blank = ' '.repeat(iconWidth);

  return Array.from({ length: height }, (_, row) =>
    `  ${icon[row] ?? blank}${ICON_GAP}${lines[row - start] ?? ''}`.trimEnd(),
  );
}

export function renderLocation(
  view: LocationView,
  c: Palette,
  icons: Map<string, string[]> = new Map(),
  columns = 80,
): string {
  const lines: string[] = [];

  lines.push(c.bold(view.name));
  lines.push(c.dim(view.game.version ? `${view.game.label} · ${generationLabel(view.game.generation)}` : 'All games'));

  if (view.areas.length === 0) {
    lines.push('', c.dim('  No wild encounters recorded here for this game.'));
  }

  const iconWidth = Math.max(0, ...[...icons.values()].map((icon) => (icon[0] ? visibleWidth(icon[0]) : 0)));

  for (const area of view.areas) {
    lines.push('', c.heading(view.areas.length > 1 && area.name ? area.name : 'Wild Pokémon'));
    const width = Math.max(...area.pokemon.map((entry) => entry.name.length));
    area.pokemon.forEach((entry, index) => {
      const versions = view.game.version === null ? formatVersions(entry.versions, c) : '';
      const methods = `${formatMethods(entry.methods, c)}${versions}`;

      if (icons.size === 0) {
        lines.push(`  ${entry.name.padEnd(width)}  ${c.dim('—')} ${methods}`);
        return;
      }

      if (index > 0) lines.push('');
      lines.push(...renderWithIcon(entry, methods, icons.get(entry.slug) ?? [], iconWidth, columns, c));
    });
  }

  return ['', ...lines, ''].join('\n');
}
