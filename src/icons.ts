import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { ClientApplication } from "discord.js";

const FILE_NAME = /^(\w{2,32})\.png$/;

const uploaded = new Map<string, string>();

/** The bot's own emoji with this name, or the plain emoji if it hasn't been uploaded. */
export function icon(name: string, fallback: string): string {
  return uploaded.get(name) ?? fallback;
}

/** Learns which icons the bot's app already has. */
export async function loadIcons(application: ClientApplication): Promise<void> {
  const emojis = await application.emojis.fetch();
  for (const emoji of emojis.values()) uploaded.set(emoji.name, emoji.toString());
}

/**
 * Uploads each PNG in the folder as an emoji owned by the bot's app, named after the file.
 * Emojis that are already there are left alone. Returns how many were added.
 */
export async function uploadIcons(application: ClientApplication, folder: string): Promise<number> {
  if (!existsSync(folder)) return 0;
  let added = 0;
  for (const file of readdirSync(folder)) {
    const name = FILE_NAME.exec(file)?.[1];
    if (!name || uploaded.has(name)) continue;
    try {
      const emoji = await application.emojis.create({ attachment: join(folder, file), name });
      uploaded.set(name, emoji.toString());
      added++;
    } catch (error) {
      console.error(`Could not upload the icon ${file}:`, error);
    }
  }
  return added;
}
