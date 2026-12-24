import assert from "node:assert/strict";
import { test } from "node:test";
import { PermissionsBitField, type Client, type Interaction } from "discord.js";
import { Bot } from "../src/bot.ts";
import { commands } from "../src/commands.ts";
import { Store } from "../src/store.ts";
import { boardView, missionView, rosterView } from "../src/views.ts";

/** Stands in for Discord: remembers what each channel holds and what was sent. */
class FakeDiscord {
  sent: { channel: string; id: string; payload: any }[] = [];
  edits: { channel: string; id: string; payload: any }[] = [];
  blocked = new Set<string>();
  canAttach = true;

  client = {
    user: {},
    channels: {
      fetch: async (id: string) => {
        if (this.blocked.has(id)) throw new Error("Missing Access");
        return {
          id,
          guild: {},
          isTextBased: () => true,
          permissionsFor: () => new PermissionsBitField(this.canAttach ? "AttachFiles" : []),
          send: async (payload: any) => {
            for (const part of [...(payload.embeds ?? []), ...(payload.components ?? [])]) part.toJSON();
            const message = { channel: id, id: `m${this.sent.length + 1}`, payload };
            this.sent.push(message);
            return message;
          },
          messages: {
            edit: async (messageId: string, payload: any) => void this.edits.push({ channel: id, id: messageId, payload }),
            delete: async () => {},
          },
        };
      },
    },
  } as unknown as Client;

  last(channel: string) {
    return this.sent.filter((message) => message.channel === channel).at(-1)!;
  }
}

const GM_ROLE = "gm-role";

function harness() {
  const discord = new FakeDiscord();
  const store = new Store(":memory:");
  const bot = new Bot(discord.client, store);

  const base = (user: string, kind: string) => {
    const replies: any[] = [];
    const is = (name: string) => () => name === kind;
    const interaction: any = {
      guildId: "guild",
      user: { id: user },
      member: {
        guild: { id: "guild" },
        permissions: new PermissionsBitField(user === "admin" ? "ManageGuild" : []),
        roles: { cache: new Map(user.startsWith("gm") ? [[GM_ROLE, {}]] : []) },
      },
      appPermissions: new PermissionsBitField("AttachFiles"),
      deferred: false,
      replied: false,
      inCachedGuild: () => true,
      isAutocomplete: is("autocomplete"),
      isChatInputCommand: is("command"),
      isButton: is("button"),
      isStringSelectMenu: is("select"),
      deferReply: async () => { interaction.deferred = true; },
    };
    for (const method of ["reply", "editReply", "followUp", "update", "respond"]) {
      interaction[method] = async (payload: any) => { interaction.replied = true; replies.push(payload); };
    }
    return { interaction, replies };
  };

  const run = async (user: string, name: string, options: Record<string, unknown> = {}): Promise<any> => {
    const { interaction, replies } = base(user, "command");
    const [command, sub] = name.split(" ");
    const get = (option: string) => options[option] ?? null;
    interaction.commandName = command;
    interaction.options = {
      getSubcommand: () => sub ?? null,
      getString: get, getInteger: get, getBoolean: get,
      getChannel: (option: string) => (options[option] ? { id: options[option] } : null),
      getUser: (option: string) => (options[option] ? { id: options[option], bot: options[option] === "robot" } : null),
      getRole: (option: string) => (options[option] ? { id: options[option] } : null),
    };
    await bot.handle(interaction as Interaction);
    return replies.at(-1);
  };

  const press = async (user: string, customId: string, messageId = "elsewhere"): Promise<any> => {
    const { interaction, replies } = base(user, "button");
    interaction.customId = customId;
    interaction.message = { id: messageId, attachments: new Map([["card", {}]]) };
    await bot.handle(interaction as Interaction);
    return replies.at(-1);
  };

  const setup = () => run("admin", "setup", { board: "board", posts: "posts", gm_role: GM_ROLE });
  const add = (user: string, options: Record<string, unknown> = {}) =>
    run(user, "mission add", { title: "Delivery", description: "Carry it", reward: "2,000 RU", danger: "Low", start: "start", ...options });
  return { bot, discord, store, run, press, setup, add };
}

test("a mission goes from posted to full to launched to closed", async () => {
  const { discord, store, run, press, setup, add } = harness();
  await setup();
  assert.equal(discord.last("board").id, "m1");

  assert.match((await add("ann")).content, /Added \*\*#1/);
  assert.match(discord.last("posts").payload.content, /New mission/);
  assert.equal(discord.edits.at(-1)!.id, "m1");

  await press("bob", "signup|player_joined|1", "m2");
  const full = discord.last("posts").payload;
  assert.match(full.content, /all its slots filled/);
  assert.deepEqual(full.allowedMentions, { users: ["ann"], roles: [GM_ROLE] });

  assert.match((await run("ann", "mission launch", { id: 1 })).content, /Only GMs/);
  assert.equal(store.getMission("guild", 1)!.status, "AVAILABLE");
  assert.match((await run("gm1", "mission launch", { id: 1 })).content, /Launched/);
  assert.deepEqual(discord.last("start").payload.allowedMentions, { users: ["ann", "bob"] });
  assert.equal(store.getMission("guild", 1)!.status, "ACTIVE");

  await run("gm1", "mission close", { id: 1 });
  assert.equal(store.openMissions("guild").length, 0);
});

test("the GM who joined is pinged instead of the whole role, and only once", async () => {
  const { discord, press, setup, add } = harness();
  await setup();
  await add("ann", { players: 1, gms: 1, join: true });
  await press("gm1", "signup|gm_joined|1");
  assert.deepEqual(discord.last("posts").payload.allowedMentions, { users: ["ann", "gm1"], roles: [] });
  await press("gm1", "signup|gm_joined|1");
  await press("gm1", "signup|gm_joined|1");
  assert.match(discord.last("posts").payload.content, /all its slots filled/);
  assert.deepEqual(discord.last("posts").payload.allowedMentions, { parse: [] });
});

test("commands explain what is wrong", async () => {
  const { run, setup, add } = harness();
  assert.match((await add("ann")).content, /isn't set up/);
  assert.match((await run("ann", "setup", { board: "b", posts: "p", gm_role: "g" })).content, /manage the server/);
  await setup();
  assert.match((await add("ann", { players: 1 })).content, /at least 1 player and 1 GM/);
  assert.match((await run("ann", "mission random", { start: "start" })).content, /Only GMs/);
  assert.match((await run("ann", "mission view", { id: 9 })).content, /no mission #9/);
  await add("ann");
  assert.match((await run("bob", "mission close", { id: 1 })).content, /Only GMs/);
});

test("a blocked posts channel gives a warning but keeps the mission", async () => {
  const { discord, store, setup, add } = harness();
  await setup();
  discord.blocked.add("posts");
  assert.match((await add("ann")).content, /couldn't post it/);
  assert.equal(store.openMissions("guild").length, 1);
});

test("the launch ping falls back to the posts channel", async () => {
  const { discord, run, press, setup, add } = harness();
  await setup();
  await add("ann");
  await press("bob", "signup|player_joined|1");
  discord.blocked.add("start");
  assert.match((await run("gm1", "mission launch", { id: 1 })).content, /went to the posts channel/);
  assert.match(discord.last("posts").payload.content, /Mission launched/);
});

test("random missions take overrides, and announcements ping who joined", async () => {
  const { discord, store, run, press, setup } = harness();
  await setup();
  assert.match((await run("gm1", "mission random", { start: "start", type: "hunt", reward: "5 bolts", players: 1 })).content, /Rolled/);
  const mission = store.getMission("guild", 1)!;
  assert.equal(mission.reward, "5 bolts");
  assert.equal(mission.gmSlots, 1);
  await press("bob", "signup|player_joined|1");
  await run("gm1", "mission announce", { id: 1, message: "Bring lamps\\nand ammo" });
  assert.deepEqual(discord.last("posts").payload.allowedMentions, { users: ["bob"] });
  assert.equal(discord.last("posts").payload.embeds[0].data.description, "Bring lamps\nand ammo");
});

test("largest allowed content fits Discord's limits", () => {
  const store = new Store(":memory:");
  const long = {
    title: "t".repeat(80), description: "d".repeat(1500), reward: "r".repeat(200), danger: "Extreme" as const, factions: "f".repeat(200),
    contact: "c".repeat(200), intro: "i".repeat(1000), startChannelId: "1".repeat(20), playerSlots: 20, gmSlots: 20,
  };
  for (let i = 0; i < 25; i++) {
    const mission = store.createMission("9".repeat(20), "8".repeat(20), long);
    store.updateMission(mission.guildId, mission.id, { postChannelId: "7".repeat(20), postMessageId: "6".repeat(20) });
    for (let user = 0; user < 80; user++) {
      const kind = (["player_joined", "gm_joined", "player_interested", "gm_willing"] as const)[user % 4]!;
      store.setSignup(mission.guildId, mission.id, String(10n ** 19n + BigInt(user)), kind);
    }
  }
  const guild = "9".repeat(20);
  const mission = store.getMission(guild, 1)!;
  for (const view of [boardView(store, guild), boardView(store, guild, "ACTIVE", 7), rosterView(store, guild), missionView(mission, store.signups(guild, 1), null), missionView(mission, store.signups(guild, 1), { complete: true })]) {
    const embed = view.embeds[0]!.toJSON();
    const fields = embed.fields ?? [];
    const size = [embed.title, embed.description, embed.footer?.text, ...fields.flatMap((f) => [f.name, f.value])].join("").length;
    assert.ok(size <= 6000, `embed is ${size} characters`);
    for (const field of fields) assert.ok(field.value.length <= 1024);
    const ids = view.components.flatMap((row) => row.toJSON().components.map((part) => ("custom_id" in part ? part.custom_id : "")));
    assert.equal(new Set(ids).size, ids.length);
  }
});

test("command definitions stay inside Discord's size limit", () => {
  assert.equal(commands.length, 5);
  for (const command of commands) assert.ok(JSON.stringify(command).length < 8000);
});

test("cards are uploaded once, then again only when the mission changes", async () => {
  const { discord, store, run, press, setup, add } = harness();
  await setup();
  await add("ann");
  const post = discord.last("posts");
  assert.equal(post.payload.files.length, 1);
  assert.equal(post.payload.embeds[0].data.fields, undefined);

  const postEdits = () => discord.edits.filter((edit) => edit.id === post.id);
  await press("bob", "signup|player_interested|1");
  assert.equal(postEdits().at(-1)!.payload.files, undefined);
  await run("ann", "mission edit", { id: 1, reward: "One bolt" });
  assert.equal(postEdits().at(-1)!.payload.files.length, 1);
  assert.deepEqual(postEdits().at(-1)!.payload.attachments, []);
  assert.equal(postEdits().length, 2);
  assert.ok(store.getMission("guild", 1)!.cardKey!.includes("One bolt"));
});

test("without Attach Files the post falls back to text, and restarting adds the card later", async () => {
  const { bot, discord, setup, add } = harness();
  discord.canAttach = false;
  await setup();
  assert.match((await add("ann")).content, /Attach Files/);
  const post = discord.last("posts");
  assert.equal(post.payload.files.length, 0);
  assert.match(post.payload.embeds[0].data.description, /Carry it/);

  discord.canAttach = true;
  await bot.refreshAll("guild");
  const edit = (id: string) => discord.edits.findLast((candidate) => candidate.id === id)!;
  assert.equal(edit(post.id).payload.files.length, 1);
  assert.equal(edit(discord.last("board").id).payload.files.length, 1);
});

test("players add XP to themselves, and GMs to anyone", async () => {
  const { run, store, setup, add } = harness();
  await setup();
  await add("ann");
  const text = (reply: any): string => reply.embeds[0].data.description;

  const first = await run("ann", "xp add", { amount: 60, note: "Boar hunt", mission: 1 });
  assert.equal(first.flags, undefined);
  assert.match(text(first), /0 → 60 XP[^]*Novice[^]*60%\*\* to Trainee \(40 XP to go\)/);
  assert.match(text(first), /Mission #1 · Delivery/);
  assert.match(text(await run("gm1", "xp add", { amount: 50, note: "Good RP", user: "ann" })), /60 → 110 XP[^]*Rank up: Novice → \*\*Trainee[^]*Added by <@gm1>/);

  assert.match((await run("bob", "xp add", { amount: 5, note: "x", user: "ann" })).content, /only add XP to yourself/);
  assert.match((await run("ann", "xp add", { amount: -5, note: "x" })).content, /Only GMs can take XP away/);
  assert.match((await run("gm1", "xp add", { amount: -500, note: "x", user: "ann" })).content, /less than 0/);
  assert.match((await run("ann", "xp add", { amount: 5, note: "x", mission: 9 })).content, /no mission #9/);
  assert.match((await run("gm1", "xp add", { amount: 5, note: "x", user: "robot" })).content, /Bots/);
  assert.equal(store.xpTotal("guild", "ann"), 110);

  assert.match(text(await run("bob", "xp check", { user: "ann" })), /110 XP/);
  const history = text(await run("bob", "xp history", { user: "ann" }));
  assert.match(history, /\+50\*\* · Good RP · by <@gm1>[^]*\+60\*\* · Boar hunt · mission #1/);
});

test("long XP histories have pages", async () => {
  const { store, press } = harness();
  for (let i = 1; i <= 23; i++) store.addXp("guild", { userId: "ann", amount: i, note: "n".repeat(200), missionId: 99999, addedBy: "8".repeat(20) });
  const last = await press("bob", "xp|next|ann|2");
  assert.match(last.embeds[0].data.footer.text, /Page 3 of 3 · 23 entries/);
  assert.equal(last.embeds[0].data.description.split("\n").length, 5);
  assert.ok((await press("bob", "xp|open|ann|0")).embeds[0].data.description.length <= 4096);
});

test("GMs change the ranks", async () => {
  const { run } = harness();
  assert.match((await run("ann", "xp rank-set", { rank: "Rookie", at: 10 })).content, /Only GMs/);
  assert.match((await run("admin", "xp rank-set", { rank: "Rookie", at: 100 })).content, /Trainee already needs 100/);
  assert.match((await run("admin", "xp rank-set", { rank: "trainee", at: 150 })).content, /\*\*trainee\*\* · 150 XP/);
  assert.doesNotMatch((await run("admin", "xp rank-remove", { rank: "legend" })).content, /Legend/);
});
