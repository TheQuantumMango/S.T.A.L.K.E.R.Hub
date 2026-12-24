import assert from "node:assert/strict";
import { test } from "node:test";
import { missionTypes, rollMission } from "../src/random.ts";
import { checkEdit, checkLaunch, checkSlots, nextSignup } from "../src/rules.ts";
import { Store, type MissionFields, type SignupKind } from "../src/store.ts";

const FIELDS: MissionFields = {
  title: "Delivery", description: "Carry it", reward: "2,000 RU", danger: "Low", factions: "Any",
  contact: "", intro: "", startChannelId: "start", playerSlots: 2, gmSlots: 0,
};

function setup(fields: Partial<MissionFields> = {}) {
  const store = new Store(":memory:");
  const mission = store.createMission("guild", "creator", { ...FIELDS, ...fields });
  const join = (user: string, kind: SignupKind | null) => store.setSignup("guild", mission.id, user, kind);
  return { store, mission, join, signups: () => store.signups("guild", mission.id) };
}

test("slots need 1 player and 1 GM, or 2 players", () => {
  checkSlots(1, 1);
  checkSlots(2, 0);
  assert.throws(() => checkSlots(1, 0));
});

test("mission numbers are separate for each server and never reused", () => {
  const { store, mission } = setup();
  store.updateMission("guild", mission.id, { status: "CLOSED" });
  assert.equal(store.createMission("guild", "x", FIELDS).id, 2);
  assert.equal(store.createMission("other", "x", FIELDS).id, 1);
  assert.deepEqual(store.openMissions("guild").map((m) => m.id), [2]);
});

test("sign-up buttons toggle, switch and respect slots", () => {
  const { mission, join, signups } = setup();
  join("a", nextSignup(mission, signups(), "a", "player_joined", false));
  assert.equal(nextSignup(mission, signups(), "a", "player_joined", false), null);
  assert.equal(nextSignup(mission, signups(), "a", "player_interested", false), "player_interested");
  join("b", "player_joined");
  assert.throws(() => nextSignup(mission, signups(), "c", "player_joined", false), /slots are taken/);
  assert.throws(() => nextSignup(mission, signups(), "c", "gm_joined", true), /doesn't need a GM/);
  assert.throws(() => nextSignup(mission, signups(), "c", "gm_joined", false), /GM role/);
});

test("switching choice keeps one sign-up per person", () => {
  const { join, signups } = setup();
  join("a", "player_interested");
  join("a", "player_joined");
  assert.deepEqual(signups(), [{ userId: "a", kind: "player_joined" }]);
});

test("launch needs full slots, or the minimum with early", () => {
  const { mission, join, signups } = setup({ playerSlots: 3, gmSlots: 1 });
  join("a", "player_joined");
  assert.throws(() => checkLaunch(mission, signups(), true), /Not enough people/);
  join("gm", "gm_joined");
  assert.throws(() => checkLaunch(mission, signups(), false), /still open/);
  checkLaunch(mission, signups(), true);
  assert.throws(() => checkLaunch({ ...mission, status: "ACTIVE" }, signups(), true), /already active/);
});

test("anyone can edit until a mission starts", () => {
  const { mission } = setup();
  checkEdit(mission, "stranger", false);
  const active = { ...mission, status: "ACTIVE" as const };
  assert.throws(() => checkEdit(active, "stranger", false));
  checkEdit(active, "creator", false);
  checkEdit(active, "gm", true);
});

test("starter tables always roll a complete mission", () => {
  const store = new Store(":memory:");
  store.seedTables("guild");
  const entries = store.entries("guild");
  assert.deepEqual(missionTypes(entries), ["artifact", "delivery", "hunt"]);
  for (let i = 0; i < 300; i++) {
    const mission = rollMission(entries, null);
    assert.doesNotMatch(JSON.stringify(mission), /\{[a-z]+\}/);
    assert.ok(mission.title && mission.description && mission.reward && mission.intro);
  }
});

test("a token rolls the same everywhere in one mission, and loops end", () => {
  const entry = (tableName: string, text: string, id = 0) => ({ id, tableName, text });
  const mutants = Array.from({ length: 50 }, (_, i) => entry("mutant", `m${i}`));
  const rolled = rollMission([entry("hunt.title", "{mutant}"), entry("hunt.description", "{mutant}"), ...mutants], "hunt");
  assert.equal(rolled.title.toLowerCase(), rolled.description);
  assert.match(rollMission([entry("loop.title", "x{a}"), entry("a", "y{a}")], "loop").title, /^X/);
  assert.throws(() => rollMission(mutants, "hunt"), /no mission types/);
});

test("seeding happens once, so deleted entries stay deleted", () => {
  const store = new Store(":memory:");
  store.seedTables("guild");
  for (const entry of store.entries("guild")) store.removeEntry("guild", entry.id);
  store.seedTables("guild");
  assert.equal(store.entries("guild").length, 0);
});
