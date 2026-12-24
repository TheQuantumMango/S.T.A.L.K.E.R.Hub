# S.T.A.L.K.E.R.Hub

Discord mission board bot for a S.T.A.L.K.E.R. Anomaly roleplay server.

One permanent message in a channel lists every mission. The bot edits that message whenever something changes, and anyone can press **Refresh**, turn pages, filter by status, or open a mission to sign up.

## Set up

1. Create an app in the [Discord Developer Portal](https://discord.com/developers/applications).
   - **Bot** page: press **Reset Token** and keep the token private. It is the bot's password.
   - **Installation** page, Guild Install: add the scopes `bot` and `applications.commands`, and the permissions View Channels, Send Messages, Embed Links, Attach Files and Read Message History.
   - Open the install link and add the bot to your server.
2. Install [Node.js](https://nodejs.org) 24, then download this repository.
3. In the repository folder, copy `.env.example` to `.env` and paste the token after `DISCORD_TOKEN=`. Git ignores `.env`, so the token is never committed.
4. Run these in the repository folder:

   ```
   npm install
   npm start
   ```

   If PowerShell says that running scripts is disabled, type `npm.cmd install` and `npm.cmd start` instead.

   The bot is ready when it prints `Logged in as …`. It stays online while that window is open.
5. In Discord, run `/setup` and choose the board channel, the posts channel and the GM role. Use separate channels, and stop members from chatting in the board channel so the board stays in view.

The bot needs its permissions in the board channel, the posts channel, and every channel where missions start. To let it ping the GM role, turn on "Allow anyone to @mention this role" for that role.

## Update

Your `.env` file, the `icons` folder and the `data` folder, which holds missions and XP, are not part of the download, so replacing the other files keeps them.

1. Stop the bot with Ctrl+C.
2. Copy the new files over the old ones, and choose to replace them.
3. Run `npm install` and `npm start` again. The bot updates the board and the open mission posts when it starts.

## Commands

| Command | Who | What it does |
| --- | --- | --- |
| `/setup` | Manage Server | Chooses the channels and GM role, and posts the board |
| `/board` | GMs | Posts the board again at the bottom of its channel |
| `/mission add` | Anyone | Adds a mission to the board |
| `/mission edit` | Anyone | Changes a mission. Once it has started, only its creator and GMs can |
| `/mission view`, `/mission roster` | Anyone | Shows one mission, or who is involved in all of them |
| `/mission launch` | GMs | Makes a mission active and pings everyone who joined |
| `/mission status` | GMs, or the poster if there are no GM slots | Marks a mission stalled or available |
| `/mission close` | Same, and posters can withdraw a mission that hasn't started | Takes a mission off the board |
| `/mission announce` | GMs | Posts extra information and pings everyone who joined |
| `/mission random` | GMs | Rolls a mission from the tables |
| `/xp add` | Anyone for themselves, GMs for anyone | Adds XP with a note and, if there was one, the mission number |
| `/xp check`, `/xp history` | Anyone | Shows someone's XP and rank, or every XP change they have had |
| `/xp ranks` | Anyone | Lists the ranks |
| `/xp rank-set`, `/xp rank-remove` | GMs | Changes the ranks |
| `/table list`, `/table add`, `/table remove` | GMs | Edits the tables |

People with Manage Server count as GMs. A mission needs at least 1 player and 1 GM, or 2 players and no GM. Type `\n` in a command for a line break.

A random mission only needs a start channel. Everything else can be rolled or given:

```
/mission random start:#cordon type:hunt danger:High players:3 gms:1
```

## Icons

Put PNG files in a folder called `icons` and restart the bot. It uploads each one as an emoji owned by the bot's app, named after the file, so they don't use up the server's emoji slots. The bot uses these names if they exist, and plain emojis if not: `new_task`, `update_task`, `task_done`, `pda_info` and `money`.

To replace an icon, delete the emoji on the **Emojis** page of the app in the Developer Portal, then restart the bot. Git ignores the folder, so don't expect icons in the download.

## Random tables

A table is a named list, and the bot picks one entry at random.

- `hunt.title`, `hunt.description`, `hunt.reward`, `hunt.danger`, `hunt.factions`, `hunt.contact` and `hunt.intro` fill in a mission of type `hunt`. Adding an entry to a new `something.title` table creates the type `something`.
- `any.reward`, `any.intro` and so on are used when a type has no table of its own.
- `{mutant}` inside an entry rolls on the table called `mutant`. It gives the same answer everywhere in one mission, so the title and description agree.

`/setup` fills in a few example tables the first time.

## Development

`npm test` runs the tests without connecting to Discord. `npm run typecheck` checks the types. Missions and XP are stored in `data/missions.db`. To back them up, stop the bot and copy the `data` folder.

| File | Job |
| --- | --- |
| `src/index.ts` | Logs in and registers the commands |
| `src/commands.ts` | Describes the slash commands to Discord |
| `src/bot.ts` | Responds to commands, buttons and menus |
| `src/rules.ts` | Decides who can do what, and when a mission is full |
| `src/random.ts` | Rolls random missions |
| `src/views.ts` | Lays out the text and buttons of the board and mission messages |
| `src/card.ts` | Draws the taskboard pictures |
| `src/xp.ts` | Works out ranks and progress, and holds the starter ranks |
| `src/icons.ts` | Uploads icons to the bot's app |
| `src/store.ts` | Saves everything in a SQLite file |
| `src/starter-tables.ts` | Example random tables |
