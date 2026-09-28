import type { SpriteSet, Sprites } from '../api/types.js';
import type { GameContext } from './game.js';

const ROMAN = ['', 'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];

const normalize = (name: string) => name.replace(/-and-/g, '-').replace(/-/g, '');

function pickField(set: SpriteSet | undefined, shiny: boolean): string | null {
  if (!set) return null;
  const order = shiny
    ? ['front_shiny_transparent', 'front_shiny', 'front_transparent', 'front_default']
    : ['front_transparent', 'front_default'];

  for (const field of order) {
    const value = set[field];
    if (typeof value === 'string') return value;
  }
  return null;
}

/**
 * Sprites are stored per version group, so a game maps straight to the artwork that
 * shipped with it. Version group keys are spelled slightly differently there
 * ("omegaruby-alphasapphire"), hence the normalized lookup.
 */
export function spriteUrl(sprites: Sprites, game: GameContext, shiny: boolean): string | null {
  const generation = sprites.versions?.[`generation-${ROMAN[game.generationId] ?? ''}`];

  if (generation && game.versionGroup) {
    const wanted = normalize(game.versionGroup.name);
    const key = Object.keys(generation).find((name) => normalize(name) === wanted);
    const fromGame = pickField(key ? generation[key] : undefined, shiny);
    if (fromGame) return fromGame;
  }

  // Games without their own sprite set (Sword/Shield only ships menu icons) fall back to
  // the default sprite rather than to a sibling game's artwork.
  return pickField(sprites, shiny);
}

// PokeAPI only has party icons for these generations.
const FIRST_ICON_GENERATION = 3;
const LAST_ICON_GENERATION = 8;

/**
 * The tiny party-menu icon, from the generation closest to the game's. Gen 1/2 menus used
 * a few generic silhouettes, so Gen 3 is the earliest icon that shows the actual Pokémon.
 */
export function iconUrl(sprites: Sprites, game: GameContext): string | null {
  const wanted = Math.min(LAST_ICON_GENERATION, Math.max(FIRST_ICON_GENERATION, game.generationId));

  for (let generation = wanted; generation >= FIRST_ICON_GENERATION; generation--) {
    const icon = sprites.versions?.[`generation-${ROMAN[generation]}`]?.icons?.front_default;
    if (typeof icon === 'string') return icon;
  }
  return null;
}
