import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { STARTER_TABLES } from "./starter-tables.ts";
import { OLD_STARTER_RANKS, STARTER_RANKS, type Rank, type XpEvent } from "./xp.ts";

export const DANGERS = ["Low", "Medium", "High", "Extreme"] as const;
export type Danger = (typeof DANGERS)[number];

export const OPEN_STATUSES = ["AVAILABLE", "ACTIVE", "STALLED"] as const;
export type OpenStatus = (typeof OPEN_STATUSES)[number];
/** CLOSED missions leave the board but stay in the database. */
export type Status = OpenStatus | "CLOSED";

export const SIGNUP_KINDS = ["gm_willing", "gm_joined", "player_interested", "player_joined"] as const;
export type SignupKind = (typeof SIGNUP_KINDS)[number];

export interface MissionFields {
  title: string;
  description: string;
  reward: string;
  danger: Danger;
  factions: string;
  contact: string;
  intro: string;
  startChannelId: string;
  playerSlots: number;
  gmSlots: number;
}

export interface Mission extends MissionFields {
  guildId: string;
  /** Counts up from 1 in each server and is never reused. */
  id: number;
  status: Status;
  creatorId: string;
  editedBy: string | null;
  postChannelId: string | null;
  postMessageId: string | null;
  /** Identifies the picture now on the mission's post, or null if it has none. */
  cardKey: string | null;
  fullNotified: boolean;
}

export interface Signup {
  userId: string;
  kind: SignupKind;
}

export interface Settings {
  boardChannelId: string;
  boardMessageId: string | null;
  postsChannelId: string;
  gmRoleId: string;
  /** Identifies the banner now on the board, or null if it has none. */
  bannerKey: string | null;
}

export interface TableEntry {
  id: number;
  tableName: string;
  text: string;
}

const COLUMNS: Record<keyof Omit<Mission, "guildId" | "id">, string> = {
  title: "title",
  description: "description",
  reward: "reward",
  danger: "danger",
  factions: "factions",
  contact: "contact",
  intro: "intro",
  startChannelId: "start_channel_id",
  playerSlots: "player_slots",
  gmSlots: "gm_slots",
  status: "status",
  creatorId: "creator_id",
  editedBy: "edited_by",
  postChannelId: "post_channel_id",
  postMessageId: "post_message_id",
  cardKey: "card_key",
  fullNotified: "full_notified",
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  guild_id TEXT PRIMARY KEY,
  board_channel_id TEXT NOT NULL,
  board_message_id TEXT,
  posts_channel_id TEXT NOT NULL,
  gm_role_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS missions (
  guild_id TEXT NOT NULL,
  id INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  reward TEXT NOT NULL,
  danger TEXT NOT NULL,
  factions TEXT NOT NULL,
  contact TEXT NOT NULL,
  intro TEXT NOT NULL,
  start_channel_id TEXT NOT NULL,
  player_slots INTEGER NOT NULL,
  gm_slots INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'AVAILABLE',
  creator_id TEXT NOT NULL,
  edited_by TEXT,
  post_channel_id TEXT,
  post_message_id TEXT,
  full_notified INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, id)
);
CREATE TABLE IF NOT EXISTS signups (
  guild_id TEXT NOT NULL,
  mission_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  position INTEGER PRIMARY KEY AUTOINCREMENT,
  UNIQUE (guild_id, mission_id, user_id)
);
CREATE TABLE IF NOT EXISTS table_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  table_name TEXT NOT NULL,
  text TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS xp_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  amount INTEGER NOT NULL,
  note TEXT NOT NULL,
  mission_id INTEGER,
  added_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS xp_events_by_user ON xp_events (guild_id, user_id);
CREATE TABLE IF NOT EXISTS ranks (
  guild_id TEXT NOT NULL,
  name TEXT NOT NULL COLLATE NOCASE,
  at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, name)
);
CREATE TABLE IF NOT EXISTS seeded_guilds (guild_id TEXT PRIMARY KEY);
`;

/** Columns added after the first version. Older databases get them on startup and keep their data. */
const ADDED_COLUMNS = [
  ["missions", "card_key"],
  ["settings", "banner_key"],
] as const;

type Row = Record<string, string | number | null>;

function toMission(row: Row): Mission {
  const mission: Record<string, unknown> = { guildId: row.guild_id, id: row.id };
  for (const [key, column] of Object.entries(COLUMNS)) mission[key] = row[column];
  mission.fullNotified = row.full_notified === 1;
  return mission as unknown as Mission;
}

/** Everything the bot remembers lives in one SQLite file, so a restart loses nothing. */
export class Store {
  private db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(SCHEMA);
    for (const [table, column] of ADDED_COLUMNS) {
      const existing = this.db.prepare(`PRAGMA table_info(${table})`).all() as Row[];
      if (!existing.some((info) => info.name === column)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`);
    }
  }

  close(): void {
    this.db.close();
  }

  private transaction<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  getSettings(guildId: string): Settings | null {
    const row = this.db.prepare("SELECT * FROM settings WHERE guild_id = ?").get(guildId) as Row | undefined;
    if (!row) return null;
    return {
      boardChannelId: row.board_channel_id as string,
      boardMessageId: row.board_message_id as string | null,
      postsChannelId: row.posts_channel_id as string,
      gmRoleId: row.gm_role_id as string,
      bannerKey: row.banner_key as string | null,
    };
  }

  saveSettings(guildId: string, settings: Settings): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO settings (guild_id, board_channel_id, board_message_id, posts_channel_id, gm_role_id, banner_key)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        guildId, settings.boardChannelId, settings.boardMessageId, settings.postsChannelId, settings.gmRoleId, settings.bannerKey,
      );
  }

  createMission(guildId: string, creatorId: string, fields: MissionFields): Mission {
    const id = this.transaction(() => {
      const row = this.db.prepare("SELECT COALESCE(MAX(id), 0) + 1 AS next FROM missions WHERE guild_id = ?").get(guildId) as Row;
      const next = row.next as number;
      this.db
        .prepare(
          `INSERT INTO missions (guild_id, id, title, description, reward, danger, factions, contact, intro,
             start_channel_id, player_slots, gm_slots, creator_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          guildId, next, fields.title, fields.description, fields.reward, fields.danger, fields.factions,
          fields.contact, fields.intro, fields.startChannelId, fields.playerSlots, fields.gmSlots, creatorId,
        );
      return next;
    });
    return this.getMission(guildId, id)!;
  }

  getMission(guildId: string, id: number): Mission | null {
    const row = this.db.prepare("SELECT * FROM missions WHERE guild_id = ? AND id = ?").get(guildId, id) as Row | undefined;
    return row ? toMission(row) : null;
  }

  /** Missions on the board, oldest first. */
  openMissions(guildId: string): Mission[] {
    const rows = this.db.prepare("SELECT * FROM missions WHERE guild_id = ? AND status != 'CLOSED' ORDER BY id").all(guildId) as Row[];
    return rows.map(toMission);
  }

  /** Every mission, closed ones included, newest first. */
  allMissions(guildId: string): Mission[] {
    const rows = this.db.prepare("SELECT * FROM missions WHERE guild_id = ? ORDER BY id DESC").all(guildId) as Row[];
    return rows.map(toMission);
  }

  updateMission(guildId: string, id: number, changes: Partial<Omit<Mission, "guildId" | "id">>): Mission {
    const entries = Object.entries(changes).filter(([, value]) => value !== undefined);
    if (entries.length > 0) {
      const assignments = entries.map(([key]) => `${COLUMNS[key as keyof typeof COLUMNS]} = ?`).join(", ");
      const values = entries.map(([, value]) => (typeof value === "boolean" ? Number(value) : value)) as (string | number | null)[];
      this.db.prepare(`UPDATE missions SET ${assignments} WHERE guild_id = ? AND id = ?`).run(...values, guildId, id);
    }
    return this.getMission(guildId, id)!;
  }

  signups(guildId: string, missionId: number): Signup[] {
    const rows = this.db
      .prepare("SELECT user_id, kind FROM signups WHERE guild_id = ? AND mission_id = ? ORDER BY position")
      .all(guildId, missionId) as Row[];
    return rows.map((row) => ({ userId: row.user_id as string, kind: row.kind as SignupKind }));
  }

  /** Each person has at most one sign-up per mission. Null removes it. */
  setSignup(guildId: string, missionId: number, userId: string, kind: SignupKind | null): void {
    this.transaction(() => {
      this.db.prepare("DELETE FROM signups WHERE guild_id = ? AND mission_id = ? AND user_id = ?").run(guildId, missionId, userId);
      if (kind) {
        this.db.prepare("INSERT INTO signups (guild_id, mission_id, user_id, kind) VALUES (?, ?, ?, ?)").run(guildId, missionId, userId, kind);
      }
    });
  }

  /** Gives a server the starter tables once. Entries it later deletes stay deleted. */
  seedTables(guildId: string): void {
    this.transaction(() => {
      const added = this.db.prepare("INSERT OR IGNORE INTO seeded_guilds VALUES (?)").run(guildId);
      if (added.changes === 0) return;
      for (const [name, entries] of Object.entries(STARTER_TABLES)) {
        for (const text of entries) this.addEntry(guildId, name, text);
      }
    });
  }

  addEntry(guildId: string, tableName: string, text: string): number {
    const result = this.db.prepare("INSERT INTO table_entries (guild_id, table_name, text) VALUES (?, ?, ?)").run(guildId, tableName, text);
    return Number(result.lastInsertRowid);
  }

  removeEntry(guildId: string, id: number): boolean {
    return this.db.prepare("DELETE FROM table_entries WHERE guild_id = ? AND id = ?").run(guildId, id).changes > 0;
  }

  entries(guildId: string): TableEntry[] {
    const rows = this.db.prepare("SELECT * FROM table_entries WHERE guild_id = ? ORDER BY table_name, id").all(guildId) as Row[];
    return rows.map((row) => ({ id: row.id as number, tableName: row.table_name as string, text: row.text as string }));
  }

  addXp(guildId: string, event: Omit<XpEvent, "id" | "createdAt">): void {
    this.db
      .prepare("INSERT INTO xp_events (guild_id, user_id, amount, note, mission_id, added_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(guildId, event.userId, event.amount, event.note, event.missionId, event.addedBy, Math.floor(Date.now() / 1000));
  }

  /** A person's XP is always the sum of their events, so the history explains the total. */
  xpTotal(guildId: string, userId: string): number {
    const row = this.db.prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM xp_events WHERE guild_id = ? AND user_id = ?").get(guildId, userId) as Row;
    return row.total as number;
  }

  /** Newest first. */
  xpEvents(guildId: string, userId: string): XpEvent[] {
    const rows = this.db.prepare("SELECT * FROM xp_events WHERE guild_id = ? AND user_id = ? ORDER BY id DESC").all(guildId, userId) as Row[];
    return rows.map((row) => ({
      id: row.id as number,
      userId: row.user_id as string,
      amount: row.amount as number,
      note: row.note as string,
      missionId: row.mission_id as number | null,
      addedBy: row.added_by as string,
      createdAt: row.created_at as number,
    }));
  }

  /** Lowest rank first. A server with no ranks gets the starter ones. */
  ranks(guildId: string): Rank[] {
    const read = () =>
      (this.db.prepare("SELECT name, at FROM ranks WHERE guild_id = ? ORDER BY at").all(guildId) as Row[]).map((row) => ({
        name: row.name as string,
        at: row.at as number,
      }));
    const ranks = read();
    if (ranks.length > 0 && !isDeepStrictEqual(ranks, OLD_STARTER_RANKS)) return ranks;
    this.transaction(() => {
      this.db.prepare("DELETE FROM ranks WHERE guild_id = ?").run(guildId);
      for (const rank of STARTER_RANKS) this.setRank(guildId, rank);
    });
    return read();
  }

  /** Adds a rank, or changes the XP of the one with this name. */
  setRank(guildId: string, rank: Rank): void {
    this.db.prepare("INSERT OR REPLACE INTO ranks (guild_id, name, at) VALUES (?, ?, ?)").run(guildId, rank.name, rank.at);
  }

  removeRank(guildId: string, name: string): boolean {
    return this.db.prepare("DELETE FROM ranks WHERE guild_id = ? AND name = ?").run(guildId, name).changes > 0;
  }
}
