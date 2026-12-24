import type { ApiReader } from '../api/client.js';
import type { Location, LocationArea, LocationAreaEncounter, LocalizedName, VersionEncounterDetail } from '../api/types.js';
import { titleCase } from '../util.js';

export interface MethodSummary {
  method: string;
  minLevel: number;
  maxLevel: number;
  chance: number;
  conditions: string[];
}

export interface EncounterEntry {
  location: string;
  areas: string[];
  versions: string[];
  methods: MethodSummary[];
}

export function placeName(names: LocalizedName[], fallback: string): string {
  return names.find((entry) => entry.language.name === 'en')?.name ?? titleCase(fallback);
}

/** "kanto-route-2-south-towards-viridian-city" under "kanto-route-2" -> "south towards viridian city" */
export function areaLabel(areaSlug: string, locationSlug: string): string | null {
  const suffix = areaSlug.startsWith(`${locationSlug}-`) ? areaSlug.slice(locationSlug.length + 1) : areaSlug;
  if (suffix === 'area' || suffix === '' || suffix === areaSlug) return null;
  return suffix.replace(/-/g, ' ');
}

/** "b1f" -> "B1F", "pokemon center" -> "Pokemon Center". */
export function areaTitle(label: string): string {
  return label
    .split(' ')
    .map((word) => (/^b?\d+f$/.test(word) ? word.toUpperCase() : titleCase(word)))
    .join(' ');
}

/** Letters and digits only, so "Bill's house" and "bills house" compare equal. */
function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{Mn}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * An area's display name, or null for the location's only/default area. The API's English area names are
 * unreliable ("Road 3"), so one is used only when it spells the same words as the slug, which keeps
 * the apostrophe in "Bill's House"; otherwise the slug is titled.
 */
export function areaName(area: Pick<LocationArea, 'name' | 'names'>, locationSlug: string): string | null {
  const label = areaLabel(area.name, locationSlug);
  if (!label) return null;
  const english = area.names?.find((entry) => entry.language.name === 'en')?.name ?? '';
  const parts = /^(.*?)\s*\((.+)\)\s*$/.exec(english);
  const candidates = parts ? [parts[2]!, parts[1]!] : [english];
  // Its punctuation and accents only: its capitals are uneven ("north gate"), so the title case stays ours.
  return areaTitle(candidates.find((text) => text !== '' && plain(text) === plain(label)) ?? label);
}

/**
 * Folds one area's `version_details` into `methods`, widening level ranges and collecting
 * conditions of methods already seen.
 */
export function mergeVersionDetails(methods: MethodSummary[], details: VersionEncounterDetail[]): void {
  const chanceByMethod = new Map<string, number>();

  for (const detail of details) {
    const perVersion = new Map<string, number>();

    for (const encounter of detail.encounter_details) {
      const method = encounter.method.name;
      perVersion.set(method, (perVersion.get(method) ?? 0) + encounter.chance);

      const summary = methods.find((item) => item.method === method);
      const conditions = encounter.condition_values.map((value) => value.name);

      if (summary) {
        summary.minLevel = Math.min(summary.minLevel, encounter.min_level);
        summary.maxLevel = Math.max(summary.maxLevel, encounter.max_level);
        for (const condition of conditions) {
          if (!summary.conditions.includes(condition)) summary.conditions.push(condition);
        }
      } else {
        methods.push({
          method,
          minLevel: encounter.min_level,
          maxLevel: encounter.max_level,
          chance: 0,
          conditions: [...conditions],
        });
      }
    }

    // The listed chance is per condition, so the rate for a method is the sum within a
    // version; across versions we keep the best one.
    for (const [method, chance] of perVersion) {
      chanceByMethod.set(method, Math.max(chanceByMethod.get(method) ?? 0, chance));
    }
  }

  for (const summary of methods) {
    const chance = chanceByMethod.get(summary.method);
    if (chance !== undefined) summary.chance = Math.max(summary.chance, Math.min(chance, 100));
  }
}

export function bestChance(methods: MethodSummary[]): number {
  return Math.max(...methods.map((method) => method.chance), 0);
}

export async function collectEncounters(
  client: ApiReader,
  encountersUrl: string,
  versionNames: string[],
): Promise<EncounterEntry[]> {
  const raw = await client.get<LocationAreaEncounter[]>(encountersUrl);
  const wanted = new Set(versionNames);

  const matching = raw
    .map((entry) => ({
      area: entry.location_area,
      details: entry.version_details.filter((detail) => wanted.size === 0 || wanted.has(detail.version.name)),
    }))
    .filter((entry) => entry.details.length > 0);

  if (matching.length === 0) return [];

  const areas = await client.getAll<LocationArea>(matching.map((entry) => entry.area.url));
  const locationUrls = [...new Set(areas.map((area) => area.location.url))];
  const locations = await client.getAll<Location>(locationUrls);
  const locationByUrl = new Map(locationUrls.map((url, index) => [url, locations[index]!]));

  const byLocation = new Map<string, EncounterEntry>();

  matching.forEach((entry, index) => {
    const area = areas[index]!;
    const location = locationByUrl.get(area.location.url)!;
    const locationName = placeName(location.names, location.name);

    const existing = byLocation.get(locationName) ?? {
      location: locationName,
      areas: [],
      versions: [],
      methods: [],
    };

    const label = areaName(area, location.name);
    if (label && !existing.areas.includes(label)) existing.areas.push(label);

    for (const detail of entry.details) {
      if (!existing.versions.includes(detail.version.name)) existing.versions.push(detail.version.name);
    }
    mergeVersionDetails(existing.methods, entry.details);

    byLocation.set(locationName, existing);
  });

  return [...byLocation.values()].sort(
    (a, b) => bestChance(b.methods) - bestChance(a.methods) || a.location.localeCompare(b.location),
  );
}
