import { UserError } from "./rules.ts";
import { DANGERS, type Danger, type TableEntry } from "./store.ts";

export type Rng = () => number;

export const TABLE_NAME = /^[a-z0-9_-]+(\.[a-z0-9_-]+)?$/;
const TOKEN = /\{([a-z0-9_.-]+)\}/g;
const MAX_DEPTH = 5;

export interface RolledMission {
  title: string;
  description: string;
  reward: string;
  danger: Danger;
  factions: string;
  contact: string;
  intro: string;
}

/** Mission types are the names that have a title table, such as "hunt" for "hunt.title". */
export function missionTypes(entries: TableEntry[]): string[] {
  const types = entries.filter((entry) => entry.tableName.endsWith(".title")).map((entry) => entry.tableName.slice(0, -".title".length));
  return [...new Set(types)].filter((type) => type !== "any").sort();
}

export function rollMission(entries: TableEntry[], type: string | null, rng: Rng = Math.random): RolledMission {
  const tables = new Map<string, string[]>();
  for (const entry of entries) tables.set(entry.tableName, [...(tables.get(entry.tableName) ?? []), entry.text]);

  const pick = <T>(options: T[]): T => options[Math.floor(rng() * options.length)]!;
  const types = missionTypes(entries);
  if (types.length === 0) throw new UserError("There are no mission types yet. Add one with `/table add table:hunt.title`.");
  const chosen = type ?? pick(types);
  if (!types.includes(chosen)) throw new UserError(`There is no mission type "${chosen}". Try one of: ${types.join(", ")}.`);

  const remembered = new Map<string, string>();
  const expand = (text: string, depth: number): string =>
    text.replace(TOKEN, (token, name: string) => {
      const known = remembered.get(name);
      if (known !== undefined) return known;
      const options = tables.get(name) ?? tables.get(`${chosen}.${name}`) ?? tables.get(`any.${name}`);
      if (!options || depth >= MAX_DEPTH) return token;
      const value = expand(pick(options), depth + 1);
      remembered.set(name, value);
      return value;
    });

  const field = (name: string): string => {
    const known = remembered.get(name);
    if (known !== undefined) return known;
    const options = tables.get(`${chosen}.${name}`) ?? tables.get(`any.${name}`);
    const value = options ? expand(pick(options), 0) : "";
    remembered.set(name, value);
    return value;
  };

  const title = field("title");
  const danger = field("danger");
  return {
    title: title.charAt(0).toUpperCase() + title.slice(1),
    description: field("description") || "Details to be decided by the GM.",
    reward: field("reward") || "To be agreed",
    danger: DANGERS.find((level) => level.toLowerCase() === danger.toLowerCase()) ?? "Medium",
    factions: field("factions") || "Any",
    contact: field("contact"),
    intro: field("intro"),
  };
}
