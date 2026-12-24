/**
 * Example tables copied into each server on /setup. GMs change them with /table.
 *
 * "hunt.title" is the title table for the mission type "hunt". Any type that has a title
 * table can be rolled. If a type has no table for a field, "any.<field>" is used.
 * {mutant} rolls on the table called "mutant", and gives the same answer everywhere in one mission.
 */
export const STARTER_TABLES: Record<string, string[]> = {
  "hunt.title": ["Hunt {mutant} near {place}", "Clear out {mutant}", "Something is stalking {place}"],
  "hunt.description": [
    "Tracks and fresh blood were found near {place}. All signs point to {mutant}. Find them and thin them out.",
    "Stalkers have stopped using the path by {place} because of {mutant}. Make it safe again and bring back proof.",
  ],
  "hunt.reward": ["1,500 RU each", "2,000 RU each, plus anything you skin", "3,000 RU split between the group"],
  "hunt.danger": ["Low", "Medium", "Medium", "High"],

  "delivery.title": ["Deliver {cargo} to {place}", "Escort needed to {place}", "Late shipment for {place}"],
  "delivery.description": [
    "The client has {cargo} that must reach {place} in one piece. Do not open it, do not lose it.",
    "The last courier carrying {cargo} never arrived at {place}. Take the replacement, and keep your eyes open on the way.",
  ],
  "delivery.reward": ["2,000 RU, split between the group", "1,200 RU each"],
  "delivery.danger": ["Low", "Low", "Medium"],

  "artifact.title": ["Artifact run at {place}", "Fresh anomalies near {place}"],
  "artifact.description": [
    "The last emission moved the anomaly field near {place}. The client is paying for whatever it left behind.",
    "A detector picked up a strong reading by {place}. Get there before anyone else does.",
  ],
  "artifact.reward": ["2,500 RU for the artifact", "Keep one find, hand over the rest"],
  "artifact.danger": ["Medium", "High"],

  "any.reward": ["1,000 RU each"],
  "any.danger": ["Low", "Medium", "High"],
  "any.factions": ["Any"],
  "any.contact": ["Sidorovich, at his bunker", "Barkeep, at the 100 Rads", "An anonymous post on the PDA network"],
  "any.intro": [
    "Your PDA buzzes with a new job. Rain drums on the roof as you gather your kit.",
    "Word of the job goes around the campfire just before dawn.",
    "The contact waits in the corner, back to the wall, and waves you over.",
  ],

  mutant: ["blind dogs", "boars", "fleshes", "snorks", "a bloodsucker"],
  place: ["the Garbage train depot", "the Cordon farmstead", "Agroprom", "the edge of Dark Valley", "the Swamps church"],
  cargo: ["a sealed case", "a crate of medical supplies", "a bag of ammunition", "an unmarked document tube"],
};
