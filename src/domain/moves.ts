import type { ApiReader } from '../api/client.js';
import type { Machine, Move, PastMoveValues, Pokemon, VersionGroup } from '../api/types.js';
import { englishName } from '../util.js';
import type { GameContext } from './game.js';

export type MoveScope = 'level' | 'all';

export interface MoveEntry {
  slug: string;
  name: string;
  type: string;
  power: number | null;
  accuracy: number | null;
  /** Level-up only. 0 means the move is learned on evolution (Gen 7+). */
  level?: number;
  /** Machine only, e.g. "TM26". */
  machine?: string;
}

export interface MoveGroups {
  versionGroup: string;
  complete: boolean;
  levelUp: MoveEntry[];
  machine: MoveEntry[];
  tutor: MoveEntry[];
  egg: MoveEntry[];
}

type Method = 'level-up' | 'machine' | 'tutor' | 'egg';
const METHODS = new Set<string>(['level-up', 'machine', 'tutor', 'egg']);

async function latestVersionGroup(client: ApiReader, pokemon: Pokemon): Promise<VersionGroup | null> {
  const urls = [
    ...new Set((pokemon.moves ?? []).flatMap((move) => move.version_group_details.map((detail) => detail.version_group.url))),
  ];
  if (urls.length === 0) return null;
  const groups = await client.getAll<VersionGroup>(urls);
  return groups.reduce((latest, group) => (group.order > latest.order ? group : latest));
}

/**
 * `past_values` holds what a field was *before* its version group, and a null field means
 * it did not change there. So each field comes from the earliest later entry that sets it.
 */
function historicalValue<K extends 'type' | 'power' | 'accuracy'>(
  move: Move,
  field: K,
  laterEntries: PastMoveValues[],
): Move[K] {
  for (const entry of laterEntries) {
    const value = entry[field];
    if (value !== null) return value as Move[K];
  }
  return move[field];
}

function machineOrder(label: string): [number, number] {
  const match = /^(TM|HM|TR)(\d+)$/.exec(label);
  if (!match) return [3, 0];
  return [match[1] === 'TM' ? 0 : match[1] === 'TR' ? 1 : 2, Number(match[2])];
}

export async function collectMoves(
  client: ApiReader,
  pokemon: Pokemon,
  game: GameContext,
  scope: MoveScope,
): Promise<MoveGroups | null> {
  const target = game.versionGroup ?? (await latestVersionGroup(client, pokemon));
  if (!target) return null;

  const learned = (pokemon.moves ?? []).flatMap((move) =>
    move.version_group_details
      .filter((detail) => detail.version_group.name === target.name && METHODS.has(detail.move_learn_method.name))
      .filter((detail) => scope === 'all' || detail.move_learn_method.name === 'level-up')
      .map((detail) => ({
        url: move.move.url,
        method: detail.move_learn_method.name as Method,
        level: detail.level_learned_at,
      })),
  );

  const moveUrls = [...new Set(learned.map((entry) => entry.url))];
  const moves = await client.getAll<Move>(moveUrls);
  const moveByUrl = new Map(moveUrls.map((url, index) => [url, moves[index]!]));

  const pastGroupUrls = [...new Set(moves.flatMap((move) => move.past_values.map((past) => past.version_group.url)))];
  const pastGroups = await client.getAll<VersionGroup>(pastGroupUrls);
  const orderByName = new Map(pastGroups.map((group) => [group.name, group.order]));

  const machineUrls = learned.some((entry) => entry.method === 'machine')
    ? [
        ...new Set(
          moves.flatMap((move) =>
            move.machines.filter((entry) => entry.version_group.name === target.name).map((entry) => entry.machine.url),
          ),
        ),
      ]
    : [];
  const machines = await client.getAll<Machine>(machineUrls);
  const machineByUrl = new Map(machineUrls.map((url, index) => [url, machines[index]!]));

  const toEntry = (move: Move): MoveEntry => {
    const later = move.past_values
      .filter((past) => (orderByName.get(past.version_group.name) ?? -Infinity) > target.order)
      .sort((a, b) => orderByName.get(a.version_group.name)! - orderByName.get(b.version_group.name)!);
    return {
      slug: move.name,
      name: englishName(move.names, move.name),
      type: historicalValue(move, 'type', later).name,
      power: historicalValue(move, 'power', later),
      accuracy: historicalValue(move, 'accuracy', later),
    };
  };

  const groups: MoveGroups = {
    versionGroup: target.name,
    complete: scope === 'all',
    levelUp: [],
    machine: [],
    tutor: [],
    egg: [],
  };

  for (const entry of learned) {
    const move = moveByUrl.get(entry.url)!;
    const base = toEntry(move);

    if (entry.method === 'level-up') {
      groups.levelUp.push({ ...base, level: entry.level });
    } else if (entry.method === 'machine') {
      const url = move.machines.find((item) => item.version_group.name === target.name)?.machine.url;
      const item = url ? machineByUrl.get(url)?.item.name : undefined;
      groups.machine.push(item ? { ...base, machine: item.toUpperCase() } : base);
    } else {
      groups[entry.method].push(base);
    }
  }

  groups.levelUp.sort((a, b) => a.level! - b.level! || a.name.localeCompare(b.name));
  groups.machine.sort((a, b) => {
    const [kindA, numberA] = machineOrder(a.machine ?? '');
    const [kindB, numberB] = machineOrder(b.machine ?? '');
    return kindA - kindB || numberA - numberB || a.name.localeCompare(b.name);
  });
  groups.tutor.sort((a, b) => a.name.localeCompare(b.name));
  groups.egg.sort((a, b) => a.name.localeCompare(b.name));

  return groups;
}
