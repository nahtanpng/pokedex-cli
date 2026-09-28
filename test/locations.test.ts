import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { VersionGroup } from '../src/api/types.js';
import type { GameContext } from '../src/domain/game.js';
import { collectLocation, resolveLocation, UnknownLocationError } from '../src/domain/locations.js';
import { fakeReader, fixture } from './helpers.js';

const resources = fixture<Record<string, unknown>>('location-route-3');
const reader = fakeReader(resources);

const red: GameContext = {
  version: null,
  versionGroup: resources['version-group/red-blue'] as VersionGroup,
  generationId: 1,
  versionNames: ['red'],
};

test('resolves a location typed without its region prefix', async () => {
  const location = await resolveLocation(reader, 'Route 3', red);
  assert.equal(location.name, 'kanto-route-3');
});

test('suggests locations of the game region on a typo', async () => {
  await assert.rejects(resolveLocation(reader, 'rout 3', red), (error: unknown) => {
    assert.ok(error instanceof UnknownLocationError);
    assert.equal(error.suggestions[0], 'kanto-route-3');
    return true;
  });
});

test('lists only the encounters of the chosen version, grouped by area', async () => {
  const location = await resolveLocation(reader, 'route 3', red);
  const areas = await collectLocation(reader, location, red.versionNames);

  assert.deepEqual(
    areas.map((area) => [area.name, area.pokemon.map((entry) => entry.slug)]),
    [
      [null, ['pidgey', 'spearow', 'jigglypuff']],
      ['Pokemon Center', ['magikarp']],
    ],
  );
});

test('adds up the chance of every slot of a method', async () => {
  const location = await resolveLocation(reader, 'route 3', red);
  const [wild] = await collectLocation(reader, location, red.versionNames);
  const spearow = wild!.pokemon.find((entry) => entry.slug === 'spearow');

  assert.deepEqual(spearow?.methods.map((method) => [method.method, method.chance]), [['walk', 45]]);
});

test('without versions every game counts', async () => {
  const location = await resolveLocation(reader, 'route 3', red);
  const [wild] = await collectLocation(reader, location, []);

  assert.ok(wild!.pokemon.some((entry) => entry.slug === 'charmander'));
});
