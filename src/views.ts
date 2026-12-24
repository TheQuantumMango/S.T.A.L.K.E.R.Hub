import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
  type MessageActionRowComponentBuilder,
} from "discord.js";
import { countJoined, STATUS_ICONS } from "./rules.ts";
import { OPEN_STATUSES, type Danger, type Mission, type OpenStatus, type Signup, type SignupKind, type Store } from "./store.ts";

export const PAGE_SIZE = 6;
export type Filter = "ALL" | OpenStatus;
export const FILTERS: Filter[] = ["ALL", ...OPEN_STATUSES];

export interface View {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
}

const DANGER_COLORS: Record<Danger, number> = { Low: 0x4f8a4b, Medium: 0xc9a227, High: 0xc4622d, Extreme: 0x9b1c1c };
const DANGER_ICONS: Record<Danger, string> = { Low: "☢️", Medium: "☢️☢️", High: "☢️☢️☢️", Extreme: "☢️☢️☢️☢️" };
const FILTER_LABELS: Record<Filter, string> = { ALL: "All", AVAILABLE: "Available", ACTIVE: "Active", STALLED: "Stalled" };

export function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function row(...components: MessageActionRowComponentBuilder[]): ActionRowBuilder<MessageActionRowComponentBuilder> {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(...components);
}

function button(id: string, label: string, style = ButtonStyle.Secondary): ButtonBuilder {
  return new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
}

/** Lists as many people as fit, then says how many more there are. */
export function mentionList(signups: Signup[], kind: SignupKind, max = 1000): string {
  const people = signups.filter((signup) => signup.kind === kind).map((signup) => `<@${signup.userId}>`);
  if (people.length === 0) return "nobody yet";
  let text = "";
  for (const [index, person] of people.entries()) {
    const next = text ? `${text}, ${person}` : person;
    if (next.length > max - 15) return `${text} and ${people.length - index} more`;
    text = next;
  }
  return text;
}

function slots(mission: Mission, signups: Signup[]): string {
  const counts = countJoined(signups);
  const gms = mission.gmSlots === 0 ? "no GM needed" : `🎲 ${counts.gms}/${mission.gmSlots} GMs`;
  return `👤 ${counts.players}/${mission.playerSlots} players · ${gms}`;
}

function postUrl(mission: Mission): string | null {
  if (!mission.postChannelId || !mission.postMessageId) return null;
  return `https://discord.com/channels/${mission.guildId}/${mission.postChannelId}/${mission.postMessageId}`;
}

export function boardView(store: Store, guildId: string, filter: Filter = "ALL", page = 0): View {
  const missions = store.openMissions(guildId).filter((mission) => filter === "ALL" || mission.status === filter);
  const lastPage = Math.max(0, Math.ceil(missions.length / PAGE_SIZE) - 1);
  const current = Math.min(Math.max(page, 0), lastPage);
  const shown = missions.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);

  const lines = shown.map((mission) => {
    const url = postUrl(mission);
    return [
      `${STATUS_ICONS[mission.status]} **#${mission.id} · ${mission.title}** · ${mission.status}`,
      `${DANGER_ICONS[mission.danger]} ${mission.danger} · ${slots(mission, store.signups(guildId, mission.id))}`,
      `💰 ${clip(mission.reward, 90)} · 🏴 ${clip(mission.factions, 60)} · 📍 <#${mission.startChannelId}>${url ? ` · [details](${url})` : ""}`,
    ].join("\n");
  });

  const embed = new EmbedBuilder()
    .setTitle("☢️ Mission Board")
    .setColor(0x2e7d4f)
    .setDescription(lines.join("\n\n") || "No missions here right now. Add one with `/mission add`.")
    .setFooter({ text: `${FILTER_LABELS[filter]} · Page ${current + 1} of ${lastPage + 1} · Updated` })
    .setTimestamp();

  const components = [
    row(
      button(`board|prev|${filter}|${current - 1}`, "Previous").setDisabled(current === 0),
      button(`board|refresh|${filter}|${current}`, "Refresh").setEmoji("🔄"),
      button(`board|next|${filter}|${current + 1}`, "Next").setDisabled(current === lastPage),
      button("roster", "Who's involved").setEmoji("👥"),
    ),
    row(
      ...FILTERS.map((option) =>
        button(`board|filter|${option}|0`, FILTER_LABELS[option], option === filter ? ButtonStyle.Primary : ButtonStyle.Secondary),
      ),
    ),
  ];
  if (shown.length > 0) {
    components.push(
      row(
        new StringSelectMenuBuilder()
          .setCustomId("pick")
          .setPlaceholder("Open a mission to read it or sign up")
          .addOptions(
            shown.map((mission) => ({
              label: clip(`#${mission.id} · ${mission.title}`, 100),
              description: `${mission.status} · ${mission.danger} danger`,
              value: String(mission.id),
            })),
          ),
      ),
    );
  }
  return { embeds: [embed], components };
}

export function missionView(mission: Mission, signups: Signup[]): View {
  const embed = new EmbedBuilder()
    .setTitle(`#${mission.id} · ${mission.title}`)
    .setColor(DANGER_COLORS[mission.danger])
    .setDescription(mission.description)
    .addFields(
      { name: "Status", value: `${STATUS_ICONS[mission.status]} ${mission.status}`, inline: true },
      { name: "Danger", value: `${DANGER_ICONS[mission.danger]} ${mission.danger}`, inline: true },
      { name: "Slots", value: slots(mission, signups), inline: true },
      { name: "Reward", value: mission.reward, inline: true },
      { name: "Factions permitted", value: mission.factions, inline: true },
      { name: "Starts in", value: `<#${mission.startChannelId}>`, inline: true },
    );
  if (mission.contact) embed.addFields({ name: "Contact", value: mission.contact });
  if (mission.intro) embed.addFields({ name: "Opening scene", value: mission.intro });
  embed.addFields({
    name: "Joined",
    value: `**Players:** ${mentionList(signups, "player_joined", 480)}\n**GMs:** ${mentionList(signups, "gm_joined", 480)}`,
  });
  embed.addFields({
    name: "Interested",
    value: `**Players:** ${mentionList(signups, "player_interested", 480)}\n**Willing to GM:** ${mentionList(signups, "gm_willing", 480)}`,
  });
  const edited = mission.editedBy ? ` · Last edited by <@${mission.editedBy}>` : "";
  embed.addFields({ name: "Posted by", value: `<@${mission.creatorId}>${edited}` });

  if (mission.status === "CLOSED") return { embeds: [embed], components: [] };
  return {
    embeds: [embed],
    components: [
      row(
        button(`signup|player_joined|${mission.id}`, "Join as player", ButtonStyle.Success),
        button(`signup|player_interested|${mission.id}`, "Interested"),
        button(`signup|gm_joined|${mission.id}`, "Join as GM", ButtonStyle.Primary).setDisabled(mission.gmSlots === 0),
        button(`signup|gm_willing|${mission.id}`, "Willing to GM"),
      ),
    ],
  };
}

export function rosterView(store: Store, guildId: string): View {
  const missions = store.openMissions(guildId);
  const embed = new EmbedBuilder().setTitle("👥 Who's involved").setColor(0x2e7d4f);
  let text = "";
  for (const [index, mission] of missions.entries()) {
    const signups = store.signups(guildId, mission.id);
    const block = [
      `${STATUS_ICONS[mission.status]} **#${mission.id} · ${mission.title}**`,
      `Players: ${mentionList(signups, "player_joined", 250)}`,
      `GMs: ${mentionList(signups, "gm_joined", 150)}`,
      `Interested: ${mentionList(signups, "player_interested", 150)}`,
      `Willing to GM: ${mentionList(signups, "gm_willing", 150)}`,
    ].join("\n");
    if (text.length + block.length > 3900) {
      text += `\n\n…and ${missions.length - index} more missions. Use \`/mission view\` to see one.`;
      break;
    }
    text += (text ? "\n\n" : "") + block;
  }
  embed.setDescription(text || "No open missions.");
  return { embeds: [embed], components: [] };
}
