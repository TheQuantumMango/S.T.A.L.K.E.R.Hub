import assert from "node:assert/strict";
import { test } from "node:test";
import { STARTER_RANKS, standing } from "../src/xp.ts";

test("progress runs from the current rank to the next", () => {
  assert.deepEqual(standing(0, STARTER_RANKS), { rank: "Novice", next: { name: "Trainee", at: 100 }, percent: 0 });
  assert.deepEqual(standing(100, STARTER_RANKS), { rank: "Trainee", next: { name: "Experienced", at: 250 }, percent: 0 });
  assert.equal(standing(249, STARTER_RANKS).percent, 99);
  assert.deepEqual(standing(9000, STARTER_RANKS), { rank: "Legend", next: null, percent: 100 });
  assert.deepEqual(standing(5, [{ name: "First", at: 10 }]), { rank: "Unranked", next: { name: "First", at: 10 }, percent: 50 });
});
