import { NotFoundError, type ApiReader } from '../api/client.js';
import type { Location, LocationArea, ResourceList } from '../api/types.js';
import { pokemonName, suggest, titleCase } from '../util.js';
import { areaLabel, bestChance, mergeVersionDetails, type MethodSummary } from './encounters.js';
import type { GameContext } from './game.js';

export interface LocationPokemon {
  slug: string;
  name: string;
  versions: string[];
  methods: MethodSummary[];
}

export interface LocationAreaEntry {
  /** null for the location's only/default area. */
  name: string | null;
  pokemon: LocationPokemon[];
}

export class UnknownLocationError extends Error {
  constructor(public readonly input: string, public readonly suggestions: string[]) {
    super(`Unknown location: ${input}`);
    this.name = 'UnknownLocationError';
  }
}

/**
 * Built from the slug because the API's English area names are unreliable ("Road 3").
 * "b1f" -> "B1F", "pokemon center" -> "Pokemon Center".
 */
function areaTitle(label: string): string {
  return label
    .split(' ')
    .map((word) => (/^b?\d+f$/.test(word) ? word.toUpperCase() : titleCase(word)))
    .join(' ');
}

function regionNames(game: GameContext): string[] {
  return game.versionGroup?.regions.map((region) => region.name) ?? [];
}

/**
 * Most location slugs carry the region ("kanto-route-3") while a player types "route 3",
 * so the game's regions are tried as prefixes after the literal slug.
 */
export async function resolveLocation(client: ApiReader, input: string, game: GameContext): Promise<Location> {
  const slug = input.trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/[.']/g, '');
  const regions = regionNames(game);

  for (const candidate of [slug, ...regions.map((region) => `${region}-${slug}`)]) {
    try {
      return await client.get<Location>(`location/${candidate}`);
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
    }
  }

  const list = await client.get<ResourceList>('location?limit=10000');
  const names = list.results.map((item) => item.name);
  const inRegion = names.filter((name) => regions.some((region) => name.startsWith(`${region}-`)));
  const suggestions = [
    ...regions.flatMap((region) => suggest(`${region}-${slug}`, inRegion)),
    ...suggest(slug, names),
  ];
  throw new UnknownLocationError(input, [...new Set(suggestions)].slice(0, 3));
}

export async function collectLocation(
  client: ApiReader,
  location: Location,
  versionNames: string[],
): Promise<LocationAreaEntry[]> {
  const areas = await client.getAll<LocationArea>(location.areas.map((area) => area.url));
  const wanted = new Set(versionNames);

  return areas
    .map((area) => {
      const pokemon = (area.pokemon_encounters ?? [])
        .map((encounter) => {
          const details = encounter.version_details.filter(
            (detail) => wanted.size === 0 || wanted.has(detail.version.name),
          );
          const methods: MethodSummary[] = [];
          mergeVersionDetails(methods, details);
          return {
            slug: encounter.pokemon.name,
            name: pokemonName(encounter.pokemon.name),
            versions: [...new Set(details.map((detail) => detail.version.name))],
            methods,
          };
        })
        .filter((entry) => entry.methods.length > 0)
        .sort((a, b) => bestChance(b.methods) - bestChance(a.methods) || a.name.localeCompare(b.name));

      const label = areaLabel(area.name, location.name);
      return { name: label ? areaTitle(label) : null, pokemon };
    })
    .filter((area) => area.pokemon.length > 0);
}
