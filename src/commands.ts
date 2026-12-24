import {
  ChannelType,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type SlashCommandSubcommandBuilder,
} from "discord.js";
import { DANGERS } from "./store.ts";

type Sub = SlashCommandSubcommandBuilder;

export const LIMITS = { title: 80, description: 1500, reward: 200, factions: 200, contact: 200, intro: 1000 } as const;
export const MAX_SLOTS = 20;
export const MAX_XP = 1_000_000;

const dangerChoices = DANGERS.map((danger) => ({ name: danger, value: danger }));

const id = (sub: Sub): Sub =>
  sub.addIntegerOption((o) => o.setName("id").setDescription("Mission number").setRequired(true).setMinValue(1).setAutocomplete(true));

function text(sub: Sub, name: keyof typeof LIMITS, description: string, required = false): Sub {
  return sub.addStringOption((o) => o.setName(name).setDescription(description).setMaxLength(LIMITS[name]).setRequired(required));
}

const danger = (sub: Sub, required = false): Sub =>
  sub.addStringOption((o) => o.setName("danger").setDescription("Danger level").addChoices(dangerChoices).setRequired(required));

const start = (sub: Sub, required = false): Sub =>
  sub.addChannelOption((o) =>
    o.setName("start").setDescription("Channel where the mission starts").addChannelTypes(ChannelType.GuildText).setRequired(required),
  );

const slotOptions = (sub: Sub): Sub =>
  sub
    .addIntegerOption((o) => o.setName("players").setDescription("Player slots").setMinValue(1).setMaxValue(MAX_SLOTS))
    .addIntegerOption((o) => o.setName("gms").setDescription("GM slots (0 for a mission without a GM)").setMinValue(0).setMaxValue(MAX_SLOTS));

const extras = (sub: Sub): Sub => {
  text(sub, "factions", "Factions permitted (default: Any)");
  text(sub, "contact", "Who to contact in character, and how");
  return text(sub, "intro", "Opening scene, posted when the mission launches");
};

const setup = new SlashCommandBuilder()
  .setName("setup")
  .setDescription("Choose the channels and GM role, and post the mission board")
  .setContexts(InteractionContextType.Guild)
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addChannelOption((o) =>
    o.setName("board").setDescription("Channel for the permanent board").addChannelTypes(ChannelType.GuildText).setRequired(true),
  )
  .addChannelOption((o) =>
    o.setName("posts").setDescription("Channel for mission posts and announcements").addChannelTypes(ChannelType.GuildText).setRequired(true),
  )
  .addRoleOption((o) => o.setName("gm_role").setDescription("Role that marks someone as a GM").setRequired(true));

const board = new SlashCommandBuilder()
  .setName("board")
  .setDescription("Post the mission board again at the bottom of its channel (GMs)")
  .setContexts(InteractionContextType.Guild);

const mission = new SlashCommandBuilder()
  .setName("mission")
  .setDescription("Add, read and run missions")
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((sub) => {
    sub.setName("add").setDescription("Add a mission to the board");
    text(sub, "title", "Short name (it doesn't have to be unique)", true);
    text(sub, "description", "What the mission is about", true);
    text(sub, "reward", "Potential rewards", true);
    danger(sub, true);
    start(sub, true);
    slotOptions(sub);
    extras(sub);
    return sub.addBooleanOption((o) => o.setName("join").setDescription("Take a player slot yourself (default: yes if there is no GM)"));
  })
  .addSubcommand((sub) => {
    id(sub.setName("edit").setDescription("Change a mission. Fill in only what should change"));
    text(sub, "title", "New name");
    text(sub, "description", "New description");
    text(sub, "reward", "New rewards");
    danger(sub);
    start(sub);
    slotOptions(sub);
    return extras(sub);
  })
  .addSubcommand((sub) => id(sub.setName("view").setDescription("Read a mission and sign up")))
  .addSubcommand((sub) => sub.setName("roster").setDescription("See who is involved in every mission"))
  .addSubcommand((sub) =>
    id(sub.setName("launch").setDescription("Start a mission and ping everyone who joined (GMs)")).addBooleanOption((o) =>
      o.setName("early").setDescription("Launch even though some slots are open"),
    ),
  )
  .addSubcommand((sub) =>
    id(sub.setName("status").setDescription("Mark a mission as stalled, or make it available again")).addStringOption((o) =>
      o
        .setName("status")
        .setDescription("New status (use /mission launch for active)")
        .setRequired(true)
        .addChoices({ name: "STALLED", value: "STALLED" }, { name: "AVAILABLE", value: "AVAILABLE" }),
    ),
  )
  .addSubcommand((sub) => id(sub.setName("close").setDescription("Take a finished or unwanted mission off the board")))
  .addSubcommand((sub) =>
    id(sub.setName("announce").setDescription("Post extra information about a mission (GMs)"))
      .addStringOption((o) => o.setName("message").setDescription("What to announce").setMaxLength(1800).setRequired(true))
      .addBooleanOption((o) => o.setName("ping").setDescription("Ping everyone who joined (default: yes)")),
  )
  .addSubcommand((sub) => {
    start(sub.setName("random").setDescription("Roll a new mission from the tables (GMs)"), true);
    sub.addStringOption((o) => o.setName("type").setDescription("Mission type (default: any)").setAutocomplete(true));
    text(sub, "title", "Use this name instead of rolling one");
    text(sub, "description", "Use this description instead of rolling one");
    text(sub, "reward", "Use this reward instead of rolling one");
    danger(sub);
    slotOptions(sub);
    return extras(sub);
  });

const table = new SlashCommandBuilder()
  .setName("table")
  .setDescription("Edit the tables that random missions are rolled from (GMs)")
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((sub) =>
    sub
      .setName("list")
      .setDescription("Show all tables, or the entries in one")
      .addStringOption((o) => o.setName("table").setDescription("Table name").setAutocomplete(true)),
  )
  .addSubcommand((sub) =>
    sub
      .setName("add")
      .setDescription("Add an entry. A new table name creates a new table")
      .addStringOption((o) =>
        o.setName("table").setDescription("Such as hunt.title or mutant").setMaxLength(50).setRequired(true).setAutocomplete(true),
      )
      .addStringOption((o) =>
        o.setName("entry").setDescription("The text. {mutant} rolls on the mutant table").setMaxLength(1000).setRequired(true),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName("remove")
      .setDescription("Remove an entry")
      .addIntegerOption((o) => o.setName("entry").setDescription("Entry number from /table list").setRequired(true).setMinValue(1)),
  );

const person = (sub: Sub, description: string): Sub => sub.addUserOption((o) => o.setName("user").setDescription(description));

const xp = new SlashCommandBuilder()
  .setName("xp")
  .setDescription("Reputation XP and ranks")
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((sub) => {
    sub
      .setName("add")
      .setDescription("Add XP to yourself. GMs can add it to anyone")
      .addIntegerOption((o) =>
        o
          .setName("amount")
          .setDescription("How much XP. GMs can use a negative number to correct a mistake")
          .setMinValue(-MAX_XP)
          .setMaxValue(MAX_XP)
          .setRequired(true),
      )
      .addStringOption((o) => o.setName("note").setDescription("What it was for").setMaxLength(200).setRequired(true))
      .addIntegerOption((o) => o.setName("mission").setDescription("Mission number, if it was a mission").setMinValue(1).setAutocomplete(true));
    return person(sub, "Who gets the XP (GMs only, default: you)");
  })
  .addSubcommand((sub) => person(sub.setName("check").setDescription("See someone's XP, rank and progress"), "Whose XP (default: yours)"))
  .addSubcommand((sub) => person(sub.setName("history").setDescription("List every XP change someone has had"), "Whose history (default: yours)"))
  .addSubcommand((sub) => sub.setName("ranks").setDescription("List the ranks and the XP they need"))
  .addSubcommand((sub) =>
    sub
      .setName("rank-set")
      .setDescription("Add a rank, or change how much XP it needs (GMs)")
      .addStringOption((o) => o.setName("rank").setDescription("Rank name").setMaxLength(40).setRequired(true).setAutocomplete(true))
      .addIntegerOption((o) => o.setName("at").setDescription("XP needed to reach it").setMinValue(0).setMaxValue(MAX_XP).setRequired(true)),
  )
  .addSubcommand((sub) =>
    sub
      .setName("rank-remove")
      .setDescription("Remove a rank (GMs)")
      .addStringOption((o) => o.setName("rank").setDescription("Rank name").setRequired(true).setAutocomplete(true)),
  );

export const commands = [setup, board, mission, table, xp].map((command) => command.toJSON());
