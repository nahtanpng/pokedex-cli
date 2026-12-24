import assert from 'node:assert/strict';
import { test } from 'node:test';
import { areaName } from '../src/domain/encounters.js';

const en = (name: string) => [{ name, language: { name: 'en', url: '' } }];

test('keeps the apostrophe when the English name spells the slug', () => {
  assert.equal(areaName({ name: 'goldenrod-city-bills-house', names: en("Goldenrod City (Bill's house)") }, 'goldenrod-city'), "Bill's House");
  assert.equal(areaName({ name: 'goldenrod-city-north-gate', names: en('Goldenrod City (north gate)') }, 'goldenrod-city'), 'North Gate');
});

test('writes floors in capitals', () => {
  assert.equal(areaName({ name: 'mt-moon-1f', names: [] }, 'mt-moon'), '1F');
  assert.equal(areaName({ name: 'mt-moon-b1f', names: en('Mt. Moon (B1F)') }, 'mt-moon'), 'B1F');
});

test('ignores an English name that says something else', () => {
  assert.equal(areaName({ name: 'kanto-route-3-pokemon-center', names: en('Pokemon Center (Road 3)') }, 'kanto-route-3'), 'Pokemon Center');
  assert.equal(areaName({ name: 'mt-coronet-1f-route-207', names: en('Mount Coronet (1F Road 207)') }, 'mt-coronet'), '1F Route 207');
});

test('falls back to the slug, and the default area has no name', () => {
  assert.equal(areaName({ name: 'kanto-route-2-south-towards-viridian-city', names: [] }, 'kanto-route-2'), 'South Towards Viridian City');
  assert.equal(areaName({ name: 'kanto-route-3-area', names: en('Road 3') }, 'kanto-route-3'), null);
});
