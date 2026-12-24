import {
  AttachmentBuilder,
  DiscordAPIError,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type GuildMember,
  type Interaction,
  type StringSelectMenuInteraction,
  type TextChannel,
} from "discord.js";
import { BANNER_KEY, cardKey, drawBanner, drawCard, type Card } from "./card.ts";
import { LIMITS } from "./commands.ts";
import { icon } from "./icons.ts";
import { missionTypes, rollMission, TABLE_NAME } from "./random.ts";
import { canManage, checkEdit, checkLaunch, checkSlots, countJoined, isFull, nextSignup, UserError } from "./rules.ts";
import type { Danger, Mission, MissionFields, OpenStatus, Settings, SignupKind, Store } from "./store.ts";
import { boardView, clip, missionView, ranksText, rosterView, xpChangeView, xpHistoryView, xpView, type Filter, type View } from "./views.ts";

type Command = ChatInputCommandInteraction<"cached">;

type Reply = View & { files?: AttachmentBuilder[] };

const CARD_CACHE_SIZE = 50;
const EPHEMERAL = MessageFlags.Ephemeral;

/** Slash command options are single-line, so people type \n for a line break. */
const withLineBreaks = (text: string): string => text.replaceAll("\\n", "\n");

const label = (mission: Mission): string => `**#${mission.id} · ${mission.title}**`;

function isCode(error: unknown, code: number): boolean {
  return error instanceof DiscordAPIError && error.code === code;
}

export class Bot {
  private client: Client;
  private store: Store;
  private cards = new Map<string, Card>();

  constructor(client: Client, store: Store) {
    this.client = client;
    this.store = store;
  }

  async handle(interaction: Interaction): Promise<void> {
    if (!interaction.inCachedGuild()) return;
    try {
      if (interaction.isAutocomplete()) await this.autocomplete(interaction);
      else if (interaction.isChatInputCommand()) await this.command(interaction);
      else if (interaction.isButton()) await this.button(interaction);
      else if (interaction.isStringSelectMenu()) await this.pick(interaction);
    } catch (error) {
      if (!(error instanceof UserError)) console.error("Interaction failed:", error);
      if (interaction.isAutocomplete()) return;
      const content = error instanceof UserError ? error.message : "Something went wrong. The bot's log has the details.";
      const reply = interaction.deferred || interaction.replied
        ? interaction.followUp({ content, flags: EPHEMERAL })
        : interaction.reply({ content, flags: EPHEMERAL });
      await reply.catch((failure) => console.error("Could not report the error:", failure));
    }
  }

  // Helpers

  private settings(guildId: string): Settings {
    const settings = this.store.getSettings(guildId);
    if (!settings) throw new UserError("The board isn't set up yet. Someone who can manage the server needs to run `/setup`.");
    return settings;
  }

  private mission(guildId: string, id: number): Mission {
    const mission = this.store.getMission(guildId, id);
    if (!mission) throw new UserError(`There is no mission #${id}.`);
    return mission;
  }

  private isGm(member: GuildMember): boolean {
    const role = this.store.getSettings(member.guild.id)?.gmRoleId;
    return member.permissions.has(PermissionFlagsBits.ManageGuild) || (role !== undefined && member.roles.cache.has(role));
  }

  private requireGm(member: GuildMember): void {
    if (!this.isGm(member)) throw new UserError("Only GMs can do that.");
  }

  private async channel(id: string): Promise<TextChannel> {
    const channel = await this.client.channels.fetch(id);
    if (!channel?.isTextBased() || !("guild" in channel)) throw new Error(`Channel ${id} is not a server text channel`);
    return channel as TextChannel;
  }

  private card(mission: Mission): Card {
    const key = cardKey(mission);
    let card = this.cards.get(key);
    if (!card) {
      card = drawCard(mission);
      if (this.cards.size >= CARD_CACHE_SIZE) this.cards.delete(this.cards.keys().next().value!);
      this.cards.set(key, card);
    }
    return card;
  }

  private view(mission: Mission, hasCard: boolean): View {
    return missionView(mission, this.store.signups(mission.guildId, mission.id), hasCard ? this.card(mission) : null);
  }

  private cardFile(mission: Mission): AttachmentBuilder {
    return new AttachmentBuilder(this.card(mission).png, {
      name: `task-${mission.id}.png`,
      description: clip(`${mission.title}. Danger: ${mission.danger}. Reward: ${mission.reward}. ${mission.description}`, 1000),
    });
  }

  /** A private copy of the mission, with its card if the bot may attach files here. */
  private privateView(mission: Mission, canAttach: boolean): Reply {
    return { ...this.view(mission, canAttach), files: canAttach ? [this.cardFile(mission)] : [] };
  }

  private canAttach(channel: TextChannel): boolean {
    return channel.permissionsFor(this.client.user!)?.has(PermissionFlagsBits.AttachFiles) ?? false;
  }

  /**
   * The mission's public post. Discord keeps a message's picture unless told otherwise, so the
   * card is only uploaded when it is missing or out of date.
   */
  private post(mission: Mission, channel: TextChannel) {
    const key = cardKey(mission);
    if (mission.cardKey === key) return { payload: this.view(mission, true), key };
    const attach = this.canAttach(channel);
    const files = attach ? [this.cardFile(mission)] : [];
    return { payload: { ...this.view(mission, attach), files, attachments: [] }, key: attach ? key : null };
  }

  /** Brings every open mission's post and the board up to date, so a new version shows straight away. */
  async refreshAll(guildId: string): Promise<void> {
    if (!this.store.getSettings(guildId)) return;
    for (const mission of this.store.openMissions(guildId)) {
      await this.updatePost(mission).catch((error) => console.error(`Could not update the post for mission ${mission.id}:`, error));
    }
    await this.updateBoard(guildId).catch((error) => console.error("Could not update the board:", error));
  }

  private async updatePost(mission: Mission): Promise<void> {
    if (!mission.postChannelId || !mission.postMessageId) return;
    const channel = await this.channel(mission.postChannelId);
    const { payload, key } = this.post(mission, channel);
    try {
      await channel.messages.edit(mission.postMessageId, payload);
      this.store.updateMission(mission.guildId, mission.id, { cardKey: key });
    } catch (error) {
      if (!isCode(error, RESTJSONErrorCodes.UnknownMessage)) throw error;
      // Someone deleted the post. The mission stays on the board, without a link.
      this.store.updateMission(mission.guildId, mission.id, { postChannelId: null, postMessageId: null, cardKey: null });
    }
  }

  /** Edits the permanent board in place, or posts it again if someone deleted it. */
  private async updateBoard(guildId: string): Promise<void> {
    const settings = this.settings(guildId);
    const channel = await this.channel(settings.boardChannelId);
    const attach = this.canAttach(channel);
    const bannerKey = attach ? BANNER_KEY : null;
    const banner = () => ({
      files: attach ? [new AttachmentBuilder(drawBanner(), { name: "taskboard.png", description: "S.T.A.L.K.E.R. Taskboard" })] : [],
    });
    if (settings.boardMessageId) {
      const upload = attach && settings.bannerKey !== BANNER_KEY;
      try {
        await channel.messages.edit(settings.boardMessageId, {
          ...boardView(this.store, guildId),
          ...(upload ? { ...banner(), attachments: [] } : {}),
        });
        if (upload) this.store.saveSettings(guildId, { ...settings, bannerKey });
        return;
      } catch (error) {
        if (!isCode(error, RESTJSONErrorCodes.UnknownMessage)) throw error;
      }
    }
    const message = await channel.send({ ...boardView(this.store, guildId), ...banner() });
    this.store.saveSettings(guildId, { ...settings, boardMessageId: message.id, bannerKey });
  }

  /**
   * Brings the mission's post and the board up to date. The change itself is already saved,
   * so a Discord failure here (such as a missing permission) becomes a warning, not an error.
   */
  private async sync(mission: Mission, alreadyShownIn?: string): Promise<string> {
    const problems: string[] = [];
    if (mission.postMessageId !== alreadyShownIn || mission.cardKey !== cardKey(mission)) {
      try {
        await this.updatePost(mission);
      } catch (error) {
        console.error(`Could not update the post for mission ${mission.id}:`, error);
        problems.push("mission post");
      }
    }
    try {
      await this.updateBoard(mission.guildId);
    } catch (error) {
      console.error("Could not update the board:", error);
      problems.push("board");
    }
    return problems.length > 0
      ? `\n⚠️ Saved, but I couldn't update the ${problems.join(" or ")}. Check that I can view, send messages and embed links in those channels.`
      : "";
  }

  private async publish(mission: Mission): Promise<{ mission: Mission; warning: string }> {
    let warning = "";
    let published = mission;
    try {
      const channel = await this.channel(this.settings(mission.guildId).postsChannelId);
      const { payload, key } = this.post(mission, channel);
      const message = await channel.send({ content: `${icon("new_task", "📢")} **New mission on the board**`, ...payload });
      published = this.store.updateMission(mission.guildId, mission.id, {
        postChannelId: channel.id,
        postMessageId: message.id,
        cardKey: key,
      });
      if (!key) warning = `\n⚠️ I need the Attach Files permission in <#${channel.id}> to add the mission's picture.`;
    } catch (error) {
      console.error(`Could not post mission ${mission.id}:`, error);
      warning = "\n⚠️ Saved, but I couldn't post it. Check that I can view, send messages and embed links in the posts channel.";
    }
    warning += await this.sync(published, published.postMessageId ?? undefined);
    return { mission: published, warning };
  }

  /**
   * Posts a message when a mission goes from open slots to full. Only a GM can launch, so it
   * pings the GMs who joined, or the whole GM role if none did. Only the first time pings.
   */
  private async announceIfFilled(mission: Mission, wasFull: boolean): Promise<void> {
    const signups = this.store.signups(mission.guildId, mission.id);
    if (wasFull || mission.status === "ACTIVE" || mission.status === "CLOSED" || !isFull(mission, signups)) return;
    const gms = signups.filter((signup) => signup.kind === "gm_joined").map((signup) => signup.userId);
    const users = [...new Set([mission.creatorId, ...gms])];
    const settings = this.settings(mission.guildId);
    const roles = gms.length === 0 ? [settings.gmRoleId] : [];
    const mentions = [...users.map((id) => `<@${id}>`), ...roles.map((id) => `<@&${id}>`)].join(" ");
    this.store.updateMission(mission.guildId, mission.id, { fullNotified: true });
    try {
      const channel = await this.channel(settings.postsChannelId);
      await channel.send({
        content: `${icon("task_done", "✅")} ${label(mission)} has all its slots filled! ${mentions}\nA GM can start it with \`/mission launch id:${mission.id}\``,
        allowedMentions: mission.fullNotified ? { parse: [] } : { users, roles },
      });
    } catch (error) {
      console.error(`Could not announce that mission ${mission.id} is full:`, error);
    }
  }

  // Slash commands

  private async command(interaction: Command): Promise<void> {
    const name = [interaction.commandName, interaction.options.getSubcommand(false)].filter(Boolean).join(" ");
    if (name === "xp add") {
      // Everyone sees XP being added, which keeps self-reported XP honest.
      await interaction.reply(this.addXp(interaction));
      return;
    }
    await interaction.deferReply({ flags: EPHEMERAL });
    const reply = await this.run(name, interaction);
    await interaction.editReply(typeof reply === "string" ? { content: reply } : reply);
  }

  private run(name: string, interaction: Command): Promise<string | Reply> {
    switch (name) {
      case "setup": return this.setup(interaction);
      case "board": return this.repostBoard(interaction);
      case "mission add": return this.add(interaction);
      case "mission edit": return this.edit(interaction);
      case "mission view": return this.show(interaction);
      case "mission roster": return this.roster(interaction);
      case "mission launch": return this.launch(interaction);
      case "mission status": return this.setStatus(interaction);
      case "mission close": return this.closeMission(interaction);
      case "mission announce": return this.announce(interaction);
      case "mission random": return this.random(interaction);
      case "table list": return this.listTables(interaction);
      case "table add": return this.addEntry(interaction);
      case "table remove": return this.removeEntry(interaction);
      case "xp check": return this.checkXp(interaction);
      case "xp history": return this.xpHistory(interaction);
      case "xp ranks": return this.listRanks(interaction);
      case "xp rank-set": return this.setRank(interaction);
      case "xp rank-remove": return this.removeRank(interaction);
      default: throw new UserError("I don't know that command.");
    }
  }

  private async setup(interaction: Command): Promise<string> {
    const { guildId, options, member } = interaction;
    if (!member.permissions.has(PermissionFlagsBits.ManageGuild)) throw new UserError("Only people who can manage the server can do that.");
    const boardChannelId = options.getChannel("board", true).id;
    const previous = this.store.getSettings(guildId);
    this.store.saveSettings(guildId, {
      boardChannelId,
      boardMessageId: previous?.boardChannelId === boardChannelId ? previous.boardMessageId : null,
      postsChannelId: options.getChannel("posts", true).id,
      gmRoleId: options.getRole("gm_role", true).id,
      bannerKey: previous?.boardChannelId === boardChannelId ? previous.bannerKey : null,
    });
    this.store.seedTables(guildId);
    try {
      await this.updateBoard(guildId);
    } catch (error) {
      console.error("Could not post the board:", error);
      throw new UserError("I couldn't post the board. Let me view, send messages and embed links in that channel, then run `/setup` again.");
    }
    if (previous?.boardMessageId && previous.boardChannelId !== boardChannelId) await this.deleteBoard(previous);
    return `The mission board is live in <#${boardChannelId}>. Add the first mission with \`/mission add\` or \`/mission random\`.`;
  }

  private async deleteBoard(settings: Settings): Promise<void> {
    if (!settings.boardMessageId) return;
    try {
      const channel = await this.channel(settings.boardChannelId);
      await channel.messages.delete(settings.boardMessageId);
    } catch (error) {
      if (!isCode(error, RESTJSONErrorCodes.UnknownMessage)) console.error("Could not delete the old board:", error);
    }
  }

  private async repostBoard(interaction: Command): Promise<string> {
    this.requireGm(interaction.member);
    const settings = this.settings(interaction.guildId);
    this.store.saveSettings(interaction.guildId, { ...settings, boardMessageId: null });
    try {
      await this.updateBoard(interaction.guildId);
    } catch (error) {
      this.store.saveSettings(interaction.guildId, settings);
      throw error;
    }
    await this.deleteBoard(settings);
    return `The board is now at the bottom of <#${settings.boardChannelId}>.`;
  }

  /** Reads the mission options that were filled in. Missing ones are undefined. */
  private fields(interaction: Command): Partial<MissionFields> {
    const { options } = interaction;
    const text = (name: string): string | undefined => {
      const value = options.getString(name);
      return value === null ? undefined : withLineBreaks(value);
    };
    return {
      title: text("title"),
      description: text("description"),
      reward: text("reward"),
      danger: (options.getString("danger") as Danger | null) ?? undefined,
      factions: text("factions"),
      contact: text("contact"),
      intro: text("intro"),
      startChannelId: options.getChannel("start")?.id,
      playerSlots: options.getInteger("players") ?? undefined,
      gmSlots: options.getInteger("gms") ?? undefined,
    };
  }

  private async add(interaction: Command): Promise<string> {
    const { guildId, user, options } = interaction;
    this.settings(guildId);
    const given = this.fields(interaction);
    const fields: MissionFields = {
      title: given.title!,
      description: given.description!,
      reward: given.reward!,
      danger: given.danger!,
      startChannelId: given.startChannelId!,
      factions: given.factions ?? "Any",
      contact: given.contact ?? "",
      intro: given.intro ?? "",
      playerSlots: given.playerSlots ?? 2,
      gmSlots: given.gmSlots ?? 0,
    };
    checkSlots(fields.playerSlots, fields.gmSlots);
    const created = this.store.createMission(guildId, user.id, fields);
    if (options.getBoolean("join") ?? fields.gmSlots === 0) this.store.setSignup(guildId, created.id, user.id, "player_joined");
    const { mission, warning } = await this.publish(created);
    await this.announceIfFilled(mission, false);
    return `Added ${label(mission)}.${warning}`;
  }

  private async random(interaction: Command): Promise<string> {
    const { guildId, user, member, options } = interaction;
    this.requireGm(member);
    this.settings(guildId);
    const given = this.fields(interaction);
    const rolled = rollMission(this.store.entries(guildId), options.getString("type"));
    const text = (name: keyof typeof LIMITS): string => given[name] ?? clip(rolled[name], LIMITS[name]);
    const fields: MissionFields = {
      title: text("title"),
      description: text("description"),
      reward: text("reward"),
      danger: given.danger ?? rolled.danger,
      factions: text("factions"),
      contact: text("contact"),
      intro: text("intro"),
      startChannelId: given.startChannelId!,
      playerSlots: given.playerSlots ?? 2,
      gmSlots: given.gmSlots ?? 1,
    };
    checkSlots(fields.playerSlots, fields.gmSlots);
    const { mission, warning } = await this.publish(this.store.createMission(guildId, user.id, fields));
    return `Rolled ${label(mission)}. Change anything with \`/mission edit id:${mission.id}\`.${warning}`;
  }

  private async edit(interaction: Command): Promise<string> {
    const { guildId, user, member, options } = interaction;
    const before = this.mission(guildId, options.getInteger("id", true));
    checkEdit(before, user.id, this.isGm(member));
    const changes = this.fields(interaction);
    if (Object.values(changes).every((value) => value === undefined)) throw new UserError("Fill in at least one thing to change.");
    const playerSlots = changes.playerSlots ?? before.playerSlots;
    const gmSlots = changes.gmSlots ?? before.gmSlots;
    checkSlots(playerSlots, gmSlots);
    const signups = this.store.signups(guildId, before.id);
    const joined = countJoined(signups);
    if (joined.players > playerSlots || joined.gms > gmSlots) {
      throw new UserError(`${joined.players} players and ${joined.gms} GMs have already joined, so there can't be fewer slots than that.`);
    }
    const mission = this.store.updateMission(guildId, before.id, { ...changes, editedBy: user.id });
    const warning = await this.sync(mission);
    await this.announceIfFilled(mission, isFull(before, signups));
    return `Updated ${label(mission)}.${warning}`;
  }

  private async show(interaction: Command): Promise<Reply> {
    const mission = this.mission(interaction.guildId, interaction.options.getInteger("id", true));
    return this.privateView(mission, interaction.appPermissions.has(PermissionFlagsBits.AttachFiles));
  }

  private async roster(interaction: Command): Promise<View> {
    return rosterView(this.store, interaction.guildId);
  }

  private async launch(interaction: Command): Promise<string> {
    const { guildId, member, options } = interaction;
    this.requireGm(member);
    const before = this.mission(guildId, options.getInteger("id", true));
    const signups = this.store.signups(guildId, before.id);
    checkLaunch(before, signups, options.getBoolean("early") ?? false);
    const mission = this.store.updateMission(guildId, before.id, { status: "ACTIVE" });

    const users = signups.filter((signup) => signup.kind.endsWith("_joined")).map((signup) => signup.userId);
    const embed = new EmbedBuilder()
      .setTitle(`#${mission.id} · ${mission.title}`)
      .setColor(0xd8392f)
      .setDescription(mission.intro || mission.description);
    if (mission.contact) embed.addFields({ name: "Contact", value: mission.contact });
    const message = {
      content: `${icon("update_task", "🔴")} **Mission launched!** Head to <#${mission.startChannelId}>. ${users.map((id) => `<@${id}>`).join(" ")}`,
      embeds: [embed],
      allowedMentions: { users },
    };
    let warning = "";
    try {
      await (await this.channel(mission.startChannelId)).send(message);
    } catch (error) {
      console.error(`Could not post in the start channel of mission ${mission.id}:`, error);
      try {
        await (await this.channel(this.settings(guildId).postsChannelId)).send(message);
        warning = `\n⚠️ I can't post in <#${mission.startChannelId}>, so the ping went to the posts channel.`;
      } catch (fallbackError) {
        console.error(`Could not ping for mission ${mission.id}:`, fallbackError);
        warning = "\n⚠️ The mission is active, but I couldn't post the ping. Check my channel permissions.";
      }
    }
    return `Launched ${label(mission)}.${warning}${await this.sync(mission)}`;
  }

  private async setStatus(interaction: Command): Promise<string> {
    const { guildId, user, member, options } = interaction;
    const before = this.mission(guildId, options.getInteger("id", true));
    if (before.status === "CLOSED") throw new UserError("This mission is closed.");
    if (!canManage(before, user.id, this.isGm(member))) throw new UserError("Only GMs can change this mission's status.");
    const mission = this.store.updateMission(guildId, before.id, { status: options.getString("status", true) as OpenStatus });
    return `${label(mission)} is now ${mission.status}.${await this.sync(mission)}`;
  }

  private async closeMission(interaction: Command): Promise<string> {
    const { guildId, user, member, options } = interaction;
    const before = this.mission(guildId, options.getInteger("id", true));
    if (before.status === "CLOSED") throw new UserError("This mission is already closed.");
    const ownIdea = before.creatorId === user.id && before.status === "AVAILABLE";
    if (!ownIdea && !canManage(before, user.id, this.isGm(member))) throw new UserError("Only GMs can close this mission.");
    const mission = this.store.updateMission(guildId, before.id, { status: "CLOSED" });
    return `Closed ${label(mission)}. It's off the board.${await this.sync(mission)}`;
  }

  private async announce(interaction: Command): Promise<string> {
    const { guildId, user, member, options } = interaction;
    this.requireGm(member);
    const mission = this.mission(guildId, options.getInteger("id", true));
    const users = (options.getBoolean("ping") ?? true)
      ? this.store.signups(guildId, mission.id).filter((signup) => signup.kind.endsWith("_joined")).map((signup) => signup.userId)
      : [];
    const channel = await this.channel(this.settings(guildId).postsChannelId);
    await channel.send({
      content: users.map((id) => `<@${id}>`).join(" "),
      embeds: [
        new EmbedBuilder()
          .setTitle(`${icon("pda_info", "📻")} #${mission.id} · ${mission.title}`)
          .setColor(0xdcd66a)
          .setDescription(withLineBreaks(options.getString("message", true)))
          .addFields({ name: "From", value: `<@${user.id}>` }),
      ],
      allowedMentions: { users },
    });
    return `Announced in <#${channel.id}>.`;
  }

  private async listTables(interaction: Command): Promise<string> {
    this.requireGm(interaction.member);
    const entries = this.store.entries(interaction.guildId);
    const name = interaction.options.getString("table");
    if (!name) {
      const counts = new Map<string, number>();
      for (const entry of entries) counts.set(entry.tableName, (counts.get(entry.tableName) ?? 0) + 1);
      const lines = [...counts].map(([table, count]) => `\`${table}\` (${count})`);
      return clip(lines.join("\n") || "There are no tables yet. Add an entry with `/table add`.", 2000);
    }
    const lines = entries.filter((entry) => entry.tableName === name).map((entry) => `**${entry.id}** · ${entry.text}`);
    return clip(lines.join("\n") || `There is no table called \`${name}\`.`, 2000);
  }

  private async addEntry(interaction: Command): Promise<string> {
    this.requireGm(interaction.member);
    const name = interaction.options.getString("table", true).trim().toLowerCase();
    if (!TABLE_NAME.test(name)) throw new UserError("Table names look like `mutant` or `hunt.title`: letters, numbers, dashes and one dot.");
    const id = this.store.addEntry(interaction.guildId, name, withLineBreaks(interaction.options.getString("entry", true)));
    return `Added entry ${id} to \`${name}\`.`;
  }

  private async removeEntry(interaction: Command): Promise<string> {
    this.requireGm(interaction.member);
    const id = interaction.options.getInteger("entry", true);
    if (!this.store.removeEntry(interaction.guildId, id)) throw new UserError(`There is no entry ${id}. Find the number with \`/table list\`.`);
    return `Removed entry ${id}.`;
  }

  private addXp(interaction: Command): View {
    const { guildId, user, member, options } = interaction;
    const target = options.getUser("user") ?? user;
    const amount = options.getInteger("amount", true);
    const missionId = options.getInteger("mission");
    const isGm = this.isGm(member);
    if (target.id !== user.id && !isGm) throw new UserError("You can only add XP to yourself. A GM can add it to other people.");
    if (target.bot) throw new UserError("Bots can't earn XP.");
    if (amount === 0) throw new UserError("The amount can't be 0.");
    if (amount < 0 && !isGm) throw new UserError("Only GMs can take XP away. Ask one to correct a mistake.");
    const mission = missionId === null ? null : this.mission(guildId, missionId);
    const before = this.store.xpTotal(guildId, target.id);
    const after = before + amount;
    if (after < 0) throw new UserError(`That would leave less than 0 XP. They have ${before}.`);
    const note = options.getString("note", true);
    this.store.addXp(guildId, { userId: target.id, amount, note, missionId, addedBy: user.id });
    return xpChangeView({ userId: target.id, addedBy: user.id, amount, note, mission, before, after }, this.store.ranks(guildId));
  }

  private async checkXp({ guildId, user, options }: Command): Promise<View> {
    return xpView(this.store, guildId, (options.getUser("user") ?? user).id);
  }

  private async xpHistory({ guildId, user, options }: Command): Promise<View> {
    return xpHistoryView(this.store, guildId, (options.getUser("user") ?? user).id);
  }

  private async listRanks({ guildId }: Command): Promise<string> {
    return clip(ranksText(this.store.ranks(guildId)), 2000);
  }

  private async setRank({ guildId, member, options }: Command): Promise<string> {
    this.requireGm(member);
    const rank = { name: options.getString("rank", true).trim(), at: options.getInteger("at", true) };
    if (!rank.name) throw new UserError("The rank needs a name.");
    const clash = this.store.ranks(guildId).find((other) => other.at === rank.at && other.name.toLowerCase() !== rank.name.toLowerCase());
    if (clash) throw new UserError(`${clash.name} already needs ${clash.at} XP. Pick another number, or remove that rank first.`);
    this.store.setRank(guildId, rank);
    return clip(`Saved. The ranks are now:\n${ranksText(this.store.ranks(guildId))}`, 2000);
  }

  private async removeRank({ guildId, member, options }: Command): Promise<string> {
    this.requireGm(member);
    const name = options.getString("rank", true).trim();
    const ranks = this.store.ranks(guildId);
    if (!ranks.some((rank) => rank.name.toLowerCase() === name.toLowerCase())) throw new UserError(`There is no rank called "${name}".`);
    if (ranks.length === 1) throw new UserError("This is the last rank. Add another one before you remove it.");
    this.store.removeRank(guildId, name);
    return clip(`Removed. The ranks are now:\n${ranksText(this.store.ranks(guildId))}`, 2000);
  }

  // Buttons, menus and suggestions

  private async button(interaction: ButtonInteraction<"cached">): Promise<void> {
    const { guildId, user } = interaction;
    const [action, detail, target, page] = interaction.customId.split("|");
    if (action === "board") {
      await interaction.update(boardView(this.store, guildId, target as Filter, Number(page)));
    } else if (action === "roster") {
      await interaction.reply({ ...rosterView(this.store, guildId), flags: EPHEMERAL });
    } else if (action === "xp") {
      const view = xpHistoryView(this.store, guildId, target!, Number(page));
      if (detail === "open") await interaction.reply({ ...view, flags: EPHEMERAL });
      else await interaction.update(view);
    } else if (action === "signup") {
      const mission = this.mission(guildId, Number(target));
      const signups = this.store.signups(guildId, mission.id);
      const next = nextSignup(mission, signups, user.id, detail as SignupKind, this.isGm(interaction.member));
      this.store.setSignup(guildId, mission.id, user.id, next);
      await interaction.update(this.view(mission, interaction.message.attachments.size > 0));
      await this.sync(mission, interaction.message.id);
      await this.announceIfFilled(mission, isFull(mission, signups));
    }
  }

  private async pick(interaction: StringSelectMenuInteraction<"cached">): Promise<void> {
    const mission = this.mission(interaction.guildId, Number(interaction.values[0]));
    const canAttach = interaction.appPermissions.has(PermissionFlagsBits.AttachFiles);
    await interaction.reply({ ...this.privateView(mission, canAttach), flags: EPHEMERAL });
  }

  private async autocomplete(interaction: AutocompleteInteraction<"cached">): Promise<void> {
    const focused = interaction.options.getFocused(true);
    const typed = String(focused.value).toLowerCase();
    let choices: { name: string; value: string | number }[];
    if (focused.name === "id") {
      choices = this.store
        .openMissions(interaction.guildId)
        .reverse()
        .map((mission) => ({ name: clip(`#${mission.id} · ${mission.title} (${mission.status})`, 100), value: mission.id }));
    } else if (focused.name === "mission") {
      choices = this.store
        .allMissions(interaction.guildId)
        .map((mission) => ({ name: clip(`#${mission.id} · ${mission.title} (${mission.status})`, 100), value: mission.id }));
    } else if (focused.name === "rank") {
      choices = this.store.ranks(interaction.guildId).map((rank) => ({ name: rank.name, value: rank.name }));
    } else {
      const entries = this.store.entries(interaction.guildId);
      const names = focused.name === "type" ? missionTypes(entries) : [...new Set(entries.map((entry) => entry.tableName))];
      choices = names.map((name) => ({ name, value: name }));
    }
    await interaction.respond(choices.filter((choice) => choice.name.toLowerCase().includes(typed)).slice(0, 25));
  }
}
