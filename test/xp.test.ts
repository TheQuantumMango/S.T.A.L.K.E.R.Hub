import assert from "node:assert/strict";
import { test } from "node:test";
import { Store } from "../src/store.ts";
import { OLD_STARTER_RANKS, STARTER_RANKS, standing } from "../src/xp.ts";

test("progress runs from the current rank to the next", () => {
  assert.deepEqual(standing(0, STARTER_RANKS), { rank: "Rookie", next: { name: "Experienced", at: 10 }, percent: 0 });
  assert.deepEqual(standing(10, STARTER_RANKS), { rank: "Experienced", next: { name: "Veteran", at: 30 }, percent: 0 });
  assert.equal(standing(29, STARTER_RANKS).percent, 95);
  assert.deepEqual(standing(9000, STARTER_RANKS), { rank: "Expert", next: null, percent: 100 });
  assert.deepEqual(standing(5, [{ name: "First", at: 10 }]), { rank: "Unranked", next: { name: "First", at: 10 }, percent: 50 });
});

test("untouched placeholder ranks are replaced, but edited ranks and XP are kept", () => {
  const store = new Store(":memory:");
  for (const guild of ["untouched", "edited"]) for (const rank of OLD_STARTER_RANKS) store.setRank(guild, rank);
  store.setRank("edited", { name: "Zone Legend", at: 9000 });
  store.addXp("untouched", { userId: "ann", amount: 40, note: "x", missionId: null, addedBy: "ann" });

  assert.deepEqual(store.ranks("untouched"), STARTER_RANKS);
  assert.equal(store.xpTotal("untouched", "ann"), 40);
  assert.equal(store.ranks("edited").length, OLD_STARTER_RANKS.length + 1);
});
