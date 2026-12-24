import type { Mission, Signup, SignupKind, Status } from "./store.ts";

/** A problem to show to the person who ran the command, in plain words. */
export class UserError extends Error {}

export interface Counts {
  players: number;
  gms: number;
}

export function countJoined(signups: Signup[]): Counts {
  return {
    players: signups.filter((signup) => signup.kind === "player_joined").length,
    gms: signups.filter((signup) => signup.kind === "gm_joined").length,
  };
}

/** At least 1 player with 1 GM, or 2 players without a GM. */
export function meetsMinimum(counts: Counts): boolean {
  return counts.gms >= 1 ? counts.players >= 1 : counts.players >= 2;
}

export function checkSlots(playerSlots: number, gmSlots: number): void {
  if (!meetsMinimum({ players: playerSlots, gms: gmSlots })) {
    throw new UserError("A mission needs at least 1 player and 1 GM, or 2 players with no GM.");
  }
}

export function isFull(mission: Mission, signups: Signup[]): boolean {
  const counts = countJoined(signups);
  return counts.players >= mission.playerSlots && counts.gms >= mission.gmSlots;
}

/** Works out what pressing a sign-up button does. Pressing your current choice again takes it back. */
export function nextSignup(
  mission: Mission,
  signups: Signup[],
  userId: string,
  pressed: SignupKind,
  isGm: boolean,
): SignupKind | null {
  if (mission.status === "CLOSED") throw new UserError("This mission is closed.");
  const current = signups.find((signup) => signup.userId === userId)?.kind;
  if (current === pressed) return null;
  if (pressed === "gm_joined" && !isGm) {
    throw new UserError("Only people with the GM role can join as GM. You can still press **Willing to GM**.");
  }
  const counts = countJoined(signups);
  if (pressed === "player_joined" && counts.players >= mission.playerSlots) {
    throw new UserError("All player slots are taken. Press **Interested** to be listed in case one opens up.");
  }
  if (pressed === "gm_joined" && counts.gms >= mission.gmSlots) {
    throw new UserError(
      mission.gmSlots === 0 ? "This mission doesn't need a GM." : "All GM slots are taken. Press **Willing to GM** to be listed as backup.",
    );
  }
  return pressed;
}

/** GMs can stall or close any mission. Whoever posted a mission with no GM slots can do that too. */
export function canManage(mission: Mission, userId: string, isGm: boolean): boolean {
  return isGm || (mission.gmSlots === 0 && mission.creatorId === userId);
}

export function checkLaunch(mission: Mission, signups: Signup[], early: boolean): void {
  if (mission.status === "ACTIVE") throw new UserError("This mission is already active.");
  if (mission.status === "CLOSED") throw new UserError("This mission is closed.");
  if (!meetsMinimum(countJoined(signups))) {
    throw new UserError("Not enough people have joined. A mission needs 1 player and 1 GM, or 2 players.");
  }
  if (!early && !isFull(mission, signups)) {
    throw new UserError("Some slots are still open. Run the command again with `early:True` to launch anyway.");
  }
}

/** Anyone can edit an idea that hasn't started. After that, only its creator and GMs can. */
export function checkEdit(mission: Mission, userId: string, isGm: boolean): void {
  if (mission.status === "CLOSED") throw new UserError("This mission is closed.");
  if (mission.status !== "AVAILABLE" && !isGm && mission.creatorId !== userId) {
    throw new UserError("This mission has already started, so only its creator or a GM can edit it.");
  }
}

export const STATUS_ICONS: Record<Status, string> = {
  AVAILABLE: "🟢",
  ACTIVE: "🔴",
  STALLED: "🟡",
  CLOSED: "⚫",
};
