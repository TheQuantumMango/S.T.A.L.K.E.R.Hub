import { Client, Events, GatewayIntentBits, type Guild } from "discord.js";
import { Bot } from "./bot.ts";
import { commands } from "./commands.ts";
import { Store } from "./store.ts";

const token = process.env.DISCORD_TOKEN;
if (!token) {
  console.error("DISCORD_TOKEN is missing. Copy .env.example to .env and paste your bot token into it.");
  process.exit(1);
}

const store = new Store(process.env.DATABASE_PATH ?? "data/missions.db");
const client = new Client({
  // Slash commands and buttons need no privileged intents.
  intents: [GatewayIntentBits.Guilds],
  // Nothing pings unless a message names exactly who to ping.
  allowedMentions: { parse: [] },
});
const bot = new Bot(client, store);

/** Commands registered per server show up straight away. */
async function register(guild: Guild): Promise<void> {
  try {
    await guild.commands.set(commands);
    console.log(`Commands ready in ${guild.name}`);
  } catch (error) {
    console.error(`Could not register commands in ${guild.name}:`, error);
  }
}

client.once(Events.ClientReady, async (ready) => {
  console.log(`Logged in as ${ready.user.tag}`);
  await Promise.all(
    ready.guilds.cache.map(async (guild) => {
      await register(guild);
      await bot.refreshAll(guild.id);
    }),
  );
});
client.on(Events.GuildCreate, register);
client.on(Events.InteractionCreate, (interaction) => bot.handle(interaction));
client.on(Events.Error, (error) => console.error("Connection error:", error));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await client.destroy();
    store.close();
    process.exit(0);
  });
}

try {
  await client.login(token);
} catch (error) {
  console.error("Could not log in. Check the token in .env.", error);
  process.exit(1);
}
