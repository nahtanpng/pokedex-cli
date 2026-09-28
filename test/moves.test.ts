import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Pokemon, VersionGroup } from '../src/api/types.js';
import type { GameContext } from '../src/domain/game.js';
import { collectMoves } from '../src/domain/moves.js';
import { fakeReader, fixture } from './helpers.js';

const BASE = 'https://pokeapi.co/api/v2';
const resources = fixture<Record<string, unknown>>('moves');
const reader = fakeReader(resources);
const charmander = resources.charmander as Pokemon;

function game(versionGroupId: number, generationId: number): GameContext {
  const versionGroup = resources[`${BASE}/version-group/${versionGroupId}/`] as VersionGroup;
  return { version: null, versionGroup, generationId, versionNames: [] };
}

const redBlue = game(1, 1);
const fireRed = game(7, 3);

test('level-up moves come from the chosen game, sorted by level', async () => {
  const moves = await collectMoves(reader, charmander, fireRed, 'level');

  assert.deepEqual(
    moves?.levelUp.map((move) => [move.level, move.name]),
    [
      [1, 'Scratch'],
      [7, 'Ember'],
    ],
  );
  assert.equal(moves?.complete, false);
  assert.deepEqual(moves?.machine, []);
});

test('moves learned at level 0 sort first', async () => {
  const evolving: Pokemon = {
    ...charmander,
    moves: charmander.moves!.map((move) => ({
      ...move,
      version_group_details: move.version_group_details.map((detail) =>
        move.move.name === 'ember' && detail.version_group.name === 'firered-leafgreen'
          ? { ...detail, level_learned_at: 0 }
          : detail,
      ),
    })),
  };

  const moves = await collectMoves(reader, evolving, fireRed, 'level');
  assert.deepEqual(moves?.levelUp.map((move) => move.level), [0, 1]);
});

test('machines carry the TM number of that game', async () => {
  const red = await collectMoves(reader, charmander, redBlue, 'all');
  const fr = await collectMoves(reader, charmander, fireRed, 'all');

  assert.deepEqual(red?.machine.map((move) => [move.machine, move.name]), [['TM38', 'Fire Blast']]);
  assert.deepEqual(fr?.machine.map((move) => [move.machine, move.name]), [['TM38', 'Fire Blast']]);
});

test('move type and power are the ones of that generation', async () => {
  const fr = await collectMoves(reader, charmander, fireRed, 'all');
  const bite = fr?.egg.find((move) => move.slug === 'bite');
  const fireBlast = fr?.machine.find((move) => move.slug === 'fire-blast');

  assert.equal(bite?.type, 'dark');
  assert.equal(fireBlast?.power, 120);
});

test('a move keeps the type it had in gen 1', async () => {
  const withBite: Pokemon = {
    ...charmander,
    moves: charmander.moves!.map((move) =>
      move.move.name === 'bite'
        ? {
            ...move,
            version_group_details: [
              { ...move.version_group_details[0]!, version_group: { name: 'red-blue', url: `${BASE}/version-group/1/` } },
            ],
          }
        : move,
    ),
  };

  const red = await collectMoves(reader, withBite, redBlue, 'all');
  const bite = red?.egg.find((move) => move.slug === 'bite');
  assert.equal(bite?.type, 'normal');
});

test('without a game the latest version group with data is used', async () => {
  const moves = await collectMoves(reader, charmander, { ...redBlue, versionGroup: null }, 'level');
  assert.equal(moves?.versionGroup, 'firered-leafgreen');
});
