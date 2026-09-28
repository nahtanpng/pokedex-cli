#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { ApiError, NotFoundError, PokeApiClient } from './api/client.js';
import type { Pokemon, PokemonSpecies, ResourceList } from './api/types.js';
import { collectEncounters } from './domain/encounters.js';
import {
  BATTLE_TYPES,
  computeMatchups,
  computeOffense,
  existsInGeneration,
  loadTypes,
  typesForGeneration,
} from './domain/effectiveness.js';
import { buildEvolutionTree, findParent, type EvolutionNode } from './domain/evolution.js';
import { generationVersionNames, resolveGame, UnknownGameError, type GameContext } from './domain/game.js';
import { collectLocation, resolveLocation, UnknownLocationError } from './domain/locations.js';
import { collectMoves, type MoveScope } from './domain/moves.js';
import { iconUrl, spriteUrl } from './domain/sprite.js';
import { renderIcon, renderSprite } from './render/sprite.js';
import { colorsEnabled, palette } from './render/colors.js';
import { renderLocation, type LocationView } from './render/location.js';
import { generationLabel, render, type PokedexView } from './render/output.js';
import { renderType, type TypeView } from './render/type.js';
import { englishName, idFromUrl, pokemonName, suggest, titleCase } from './util.js';

const DEFAULT_LOCATION_LIMIT = 10;
const SPRITE_MAX_ROWS = 18;


/**
 * Alternate forms carry no generation in the API. Only the ones worth querying on their
 * own are listed, gated by the generation their slug suffix belongs to.
 */
const FORM_GENERATION: Record<string, number> = {
  mega: 6,
  'mega-x': 6,
  'mega-y': 6,
  primal: 6,
  alola: 7,
  totem: 7,
  starter: 7,
  galar: 8,
  hisui: 8,
  gmax: 8,
  eternamax: 8,
  paldea: 9,
};

function formExistsIn(slug: string, speciesSlug: string, generationId: number): boolean {
  const suffix = slug.startsWith(`${speciesSlug}-`) ? slug.slice(speciesSlug.length + 1) : slug;
  const introduced = FORM_GENERATION[suffix];
  return introduced !== undefined && introduced <= generationId;
}

const USAGE = `
pokedex — weaknesses, evolution and wild locations from PokeAPI

Usage
  pokedex <pokemon> [options]
  pokedex type <type> [type2] [options]   Type chart: what it hits and what hits it
  pokedex where <location> [options]      Wild Pokémon found at a location

Options
  -g, --game <version>   Game version: red, yellow, gold, emerald, sword, scarlet...
      --json             Print the raw data as JSON
      --all-locations    List every location instead of the top ${DEFAULT_LOCATION_LIMIT}
      --moves            List the moves learned by level
      --all-moves        Also list TM/HM, tutor and egg moves
      --shiny            Show the shiny sprite
      --sprite           Force the sprite even when the output is piped
      --no-sprite        Skip the sprite
      --no-cache         Skip the local cache and always hit the API
      --no-color         Disable colored output
  -v, --version          Show the version
  -h, --help             Show this help

Examples
  pokedex gengar --game red
  pokedex eevee --game gold
  pokedex vulpix-alola --game sword
  pokedex charizard --game red --shiny
  pokedex charmander --game firered --moves
  pokedex type ghost --game red
  pokedex where route 3 --game red
`;

function gameLabel(game: GameContext): string {
  if (!game.version) return 'Latest games';
  return `Pokémon ${englishName(game.version.names, game.version.name)}`;
}

function gameView(game: GameContext): PokedexView['game'] {
  return {
    version: game.version?.name ?? null,
    versionGroup: game.versionGroup?.name ?? null,
    generation: game.generationId,
    label: gameLabel(game),
  };
}

async function resolveGameWithVersions(client: PokeApiClient, input: string | undefined): Promise<GameContext> {
  const game = await resolveGame(client, input);
  if (!game.version) game.versionNames = await generationVersionNames(client, game.generationId);
  return game;
}

async function findPokemon(client: PokeApiClient, input: string): Promise<Pokemon> {
  const slug = input.trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/[.']/g, '');
  try {
    return await client.get<Pokemon>(`pokemon/${slug}`);
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
    const list = await client.get<ResourceList>('pokemon?limit=100000');
    const suggestions = suggest(slug, list.results.map((item) => item.name));
    const hint = suggestions.length > 0 ? ` Did you mean: ${suggestions.join(', ')}?` : '';
    throw new UserError(`No Pokémon called "${input}".${hint}`, 1);
  }
}

class UserError extends Error {
  constructor(message: string, public readonly code: number) {
    super(message);
    this.name = 'UserError';
  }
}

function collectSpeciesNames(nodes: EvolutionNode[], into: string[] = []): string[] {
  for (const node of nodes) {
    into.push(node.species);
    collectSpeciesNames(node.children, into);
  }
  return into;
}

/** "vulpix-alola" -> "Vulpix (Alola)", using the species' localized name as the base. */
function displayName(pokemon: Pokemon, species: PokemonSpecies): string {
  const base = englishName(species.names, species.name);
  if (pokemon.name === species.name) return base;
  const suffix = pokemon.name.startsWith(`${species.name}-`) ? pokemon.name.slice(species.name.length + 1) : null;
  return suffix ? `${base} (${titleCase(suffix)})` : pokemonName(pokemon.name);
}

interface ViewOptions {
  game: string | undefined;
  allLocations: boolean;
  shiny: boolean;
  moves: MoveScope | null;
}

async function buildView(client: PokeApiClient, input: string, options: ViewOptions): Promise<PokedexView> {
  const game = await resolveGameWithVersions(client, options.game);

  const pokemon = await findPokemon(client, input);
  const species = await client.get<PokemonSpecies>(pokemon.species.url);

  const [allTypes, evolution, encounters, moves] = await Promise.all([
    loadTypes(client),
    species.evolution_chain
      ? buildEvolutionTree(client, species.evolution_chain.url, game)
      : Promise.resolve({ roots: [], hiddenSpecies: [] }),
    collectEncounters(client, pokemon.location_area_encounters, game.versionNames),
    options.moves ? collectMoves(client, pokemon, game, options.moves) : Promise.resolve(undefined),
  ]);

  const types = typesForGeneration(pokemon, game.generationId);
  const warnings: string[] = [];
  const notes: string[] = [];

  const speciesGeneration = idFromUrl(species.generation.url);
  if (game.version && speciesGeneration > game.generationId) {
    warnings.push(
      `${pokemonName(species.name)} does not exist in ${gameLabel(game)} — it was introduced in ${generationLabel(speciesGeneration)}. Data below is shown as of that game's generation.`,
    );
  }

  if (encounters.length === 0) {
    const parent = findParent(evolution.roots, species.name);
    if (parent) notes.push(`Not catchable in the wild here — evolve from ${parent.displayName}.`);
    else if (species.evolves_from_species) notes.push(`Evolves from ${pokemonName(species.evolves_from_species.name)}.`);
    if (!game.version) notes.push('Only the latest generation is searched by default — try --game <version>.');
  }

  const otherForms = species.varieties
    .map((variety) => variety.pokemon.name)
    .filter((name) => name !== pokemon.name && formExistsIn(name, species.name, game.generationId));
  if (otherForms.length > 0) {
    notes.push(`Other forms: ${otherForms.join(', ')}`);
  }

  const chainSpecies = new Set(collectSpeciesNames(evolution.roots));
  const unavailable = [...new Set(evolution.hiddenSpecies)]
    .filter((name) => !chainSpecies.has(name))
    .map(pokemonName);

  return {
    id: pokemon.id,
    slug: pokemon.name,
    name: displayName(pokemon, species),
    game: gameView(game),
    types,
    weaknesses: computeMatchups(types, allTypes, game.generationId),
    evolution: { roots: evolution.roots, unavailable },
    spriteUrl: spriteUrl(pokemon.sprites, game, options.shiny),
    locations: options.allLocations ? encounters : encounters.slice(0, DEFAULT_LOCATION_LIMIT),
    totalLocations: encounters.length,
    ...(moves !== undefined && { moves }),
    notes,
    warnings,
  };
}

async function buildTypeView(client: PokeApiClient, names: string[], gameInput: string | undefined): Promise<TypeView> {
  if (names.length > 2) throw new UserError('A Pokémon has at most two types.', 2);

  const game = await resolveGame(client, gameInput);
  const allTypes = await loadTypes(client);
  const types = names.map((name) => name.toLowerCase());

  for (const name of types) {
    const type = allTypes.get(name);
    if (!type) {
      const suggestions = suggest(name, [...allTypes.keys()]);
      const hint = suggestions.length > 0 ? ` Did you mean: ${suggestions.join(', ')}?` : '';
      throw new UserError(`No type called "${name}".${hint}`, 1);
    }
    if (!existsInGeneration(type, game.generationId)) {
      throw new UserError(
        `${titleCase(name)} does not exist in ${gameLabel(game)} — it was introduced in ${generationLabel(idFromUrl(type.generation.url))}.`,
        1,
      );
    }
  }

  return {
    types,
    game: gameView(game),
    offense: types.map((type) => ({ type, matchups: computeOffense(type, allTypes, game.generationId) })),
    defense: computeMatchups(types, allTypes, game.generationId),
  };
}

async function buildLocationView(
  client: PokeApiClient,
  input: string,
  gameInput: string | undefined,
): Promise<{ view: LocationView; game: GameContext }> {
  // Unlike a Pokémon, a place belongs to older games too, so without --game every version counts.
  const game = await resolveGame(client, gameInput);
  const location = await resolveLocation(client, input, game);

  const view = {
    slug: location.name,
    name: englishName(location.names, location.name),
    region: location.region?.name ?? null,
    game: gameView(game),
    areas: await collectLocation(client, location, game.versionNames),
  };
  return { view, game };
}

/** The party-menu icon of each Pokémon of a location, keyed by slug. */
async function loadIcons(client: PokeApiClient, view: LocationView, game: GameContext): Promise<Map<string, string[]>> {
  const slugs = [...new Set(view.areas.flatMap((area) => area.pokemon.map((entry) => entry.slug)))];
  const pokemon = await client.getAll<Pokemon>(slugs.map((slug) => `pokemon/${slug}`));

  const icons = await Promise.all(
    pokemon.map(async (entry) => {
      const url = iconUrl(entry.sprites, game) ?? spriteUrl(entry.sprites, game, false);
      if (!url) return [];
      try {
        return renderIcon(await client.getBinary(url));
      } catch {
        return [];
      }
    }),
  );

  return new Map(slugs.map((slug, index) => [slug, icons[index]!]));
}

async function loadSprite(client: PokeApiClient, url: string | null): Promise<string[]> {
  if (!url) return [];
  // The text sits beside the sprite, so it only has to fit the terminal height.
  const maxRows = Math.max(8, Math.min(SPRITE_MAX_ROWS, (process.stdout.rows ?? 40) - 2));
  try {
    return renderSprite(await client.getBinary(url), maxRows);
  } catch {
    // A sprite that fails to download or decode is not worth failing the lookup over.
    return [];
  }
}

function readVersion(): string {
  // Resolves the same way from src/ (tsx) and dist/ (published build).
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  return pkg.version;
}

async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        game: { type: 'string', short: 'g' },
        json: { type: 'boolean', default: false },
        'all-locations': { type: 'boolean', default: false },
        moves: { type: 'boolean', default: false },
        'all-moves': { type: 'boolean', default: false },
        shiny: { type: 'boolean', default: false },
        sprite: { type: 'boolean' },
        'no-sprite': { type: 'boolean', default: false },
        'no-cache': { type: 'boolean', default: false },
        'no-color': { type: 'boolean', default: false },
        version: { type: 'boolean', short: 'v', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (error) {
    console.error(`${(error as Error).message}\n${USAGE}`);
    return 2;
  }

  const { values, positionals } = parsed;

  if (values.version) {
    console.log(readVersion());
    return 0;
  }

  if (values.help || positionals.length === 0) {
    console.log(USAGE.trimStart());
    return positionals.length === 0 && !values.help ? 2 : 0;
  }

  const client = new PokeApiClient({ cache: !values['no-cache'] });
  const colors = colorsEnabled(values['no-color']);
  const print = (view: unknown, text: () => string) => console.log(values.json ? JSON.stringify(view, null, 2) : text());
  const [command, ...rest] = positionals;
  const wantsSprite = values.sprite ?? (colors && !values['no-sprite']);

  try {
    // Only a real type name makes this the type command, so "pokedex type null" still finds Type: Null.
    if (command === 'type' && rest[0] !== undefined && BATTLE_TYPES.includes(rest[0].toLowerCase())) {
      const view = await buildTypeView(client, rest, values.game);
      print(view, () => renderType(view, palette(colors)));
      return 0;
    }

    if (command === 'where') {
      if (rest.length === 0) throw new UserError(`Missing location.\n${USAGE}`, 2);
      const { view, game } = await buildLocationView(client, rest.join(' '), values.game);
      if (values.json) {
        console.log(JSON.stringify(view, null, 2));
        return 0;
      }
      const icons = wantsSprite ? await loadIcons(client, view, game) : new Map<string, string[]>();
      console.log(renderLocation(view, palette(colors), icons, process.stdout.columns ?? 80));
      return 0;
    }

    const view = await buildView(client, positionals.join('-'), {
      game: values.game,
      allLocations: values['all-locations'],
      shiny: values.shiny,
      moves: values['all-moves'] ? 'all' : values.moves ? 'level' : null,
    }).catch((error: unknown) => {
      const typo = command === 'type' && rest[0] !== undefined ? suggest(rest[0].toLowerCase(), BATTLE_TYPES) : [];
      if (error instanceof UserError && typo.length > 0) {
        throw new UserError(`No type called "${rest[0]}". Did you mean: ${typo.join(', ')}?`, 1);
      }
      throw error;
    });

    if (values.json) {
      console.log(JSON.stringify(view, null, 2));
      return 0;
    }

    const sprite = wantsSprite ? await loadSprite(client, view.spriteUrl) : [];

    console.log(render(view, palette(colors), sprite, process.stdout.columns ?? 80));
    return 0;
  } catch (error) {
    if (error instanceof UserError) {
      console.error(error.message);
      return error.code;
    }
    if (error instanceof UnknownGameError) {
      const hint = error.suggestions.length > 0 ? ` Did you mean: ${error.suggestions.join(', ')}?` : '';
      console.error(`Unknown game "${error.input}".${hint} Use a version name such as red, yellow, emerald, sword.`);
      return 2;
    }
    if (error instanceof UnknownLocationError) {
      const hint = error.suggestions.length > 0 ? ` Did you mean: ${error.suggestions.join(', ')}?` : '';
      console.error(`No location called "${error.input}".${hint}`);
      return 1;
    }
    if (error instanceof ApiError) {
      console.error(error.message);
      return 3;
    }
    console.error(error instanceof Error ? error.message : String(error));
    return 3;
  }
}

main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
