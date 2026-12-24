export interface Rank {
  name: string;
  /** XP needed to reach this rank. */
  at: number;
}

export interface XpEvent {
  id: number;
  userId: string;
  amount: number;
  note: string;
  missionId: number | null;
  addedBy: string;
  /** Seconds since 1970, which is what Discord's date format uses. */
  createdAt: number;
}

/** Ranks for a new server. The steps up are 10, 20 and 40 XP. GMs change them with /xp rank-set and /xp rank-remove. */
export const STARTER_RANKS: Rank[] = [
  { name: "Rookie", at: 0 },
  { name: "Experienced", at: 10 },
  { name: "Veteran", at: 30 },
  { name: "Expert", at: 70 },
];

/** The placeholders from before the real ranks were chosen. Servers that never changed them get the ranks above. */
export const OLD_STARTER_RANKS: Rank[] = [
  { name: "Novice", at: 0 },
  { name: "Trainee", at: 100 },
  { name: "Experienced", at: 250 },
  { name: "Professional", at: 500 },
  { name: "Veteran", at: 1000 },
  { name: "Expert", at: 2000 },
  { name: "Master", at: 4000 },
  { name: "Legend", at: 8000 },
];

export interface Standing {
  rank: string;
  /** Null at the top rank. */
  next: Rank | null;
  /** How far between the current rank and the next, from 0 to 100. */
  percent: number;
}

/** Expects ranks in order, lowest first. */
export function standing(total: number, ranks: Rank[]): Standing {
  const current = ranks.findLast((rank) => rank.at <= total);
  const next = ranks.find((rank) => rank.at > total) ?? null;
  const from = current?.at ?? 0;
  return {
    rank: current?.name ?? "Unranked",
    next,
    percent: next ? Math.floor(((total - from) / (next.at - from)) * 100) : 100,
  };
}
