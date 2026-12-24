import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { cardKey, drawCard } from "../src/card.ts";
import { Store, type MissionFields } from "../src/store.ts";

const FIELDS: MissionFields = {
  title: "Go Fetch", description: "Bring meat", reward: "2000 ru", danger: "Low", factions: "Any",
  contact: "", intro: "", startChannelId: "start", playerSlots: 2, gmSlots: 0,
};
const mission = new Store(":memory:").createMission("guild", "ann", FIELDS);

test("cards say when the text next to them has to repeat something", () => {
  assert.ok(drawCard(mission).complete);
  assert.ok(!drawCard({ ...mission, description: "word ".repeat(300) }).complete);
  assert.ok(!drawCard({ ...mission, reward: "r".repeat(200) }).complete);
  assert.ok(!drawCard({ ...mission, description: "Ask <@123> first" }).complete);
});

test("cards stay in a shape Discord shows at a readable size", () => {
  const size = (png: Buffer) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });
  for (const description of ["Short", "word ".repeat(300), "x".repeat(1500), "\n".repeat(400)]) {
    const { width, height } = size(drawCard({ ...mission, title: "T".repeat(80), contact: "c", description }).png);
    assert.equal(width, 1100);
    assert.ok(height >= 400 && height <= 700, `height is ${height}`);
  }
});

test("the card key follows what the card shows, not status or slots", () => {
  assert.equal(cardKey({ ...mission, status: "ACTIVE", playerSlots: 5 }), cardKey(mission));
  assert.notEqual(cardKey({ ...mission, danger: "High" }), cardKey(mission));
});

test("a database from the first version keeps its missions and settings", () => {
  const folder = mkdtempSync(join(tmpdir(), "stalker-"));
  const path = join(folder, "missions.db");
  const first = new Store(path);
  first.createMission("guild", "ann", FIELDS);
  first.saveSettings("guild", { boardChannelId: "b", boardMessageId: "m", postsChannelId: "p", gmRoleId: "g", bannerKey: null });
  first.close();
  const old = new DatabaseSync(path);
  old.exec("ALTER TABLE missions DROP COLUMN card_key; ALTER TABLE settings DROP COLUMN banner_key;");
  old.close();

  const upgraded = new Store(path);
  assert.equal(upgraded.getMission("guild", 1)!.title, "Go Fetch");
  assert.equal(upgraded.getMission("guild", 1)!.cardKey, null);
  assert.equal(upgraded.getSettings("guild")!.boardMessageId, "m");
  upgraded.close();
  rmSync(folder, { recursive: true });
});
