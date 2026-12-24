import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ClientApplication } from "discord.js";
import { icon, loadIcons, uploadIcons } from "../src/icons.ts";

test("only new, well-named PNG files are uploaded, and one failure doesn't stop the rest", async () => {
  const folder = mkdtempSync(join(tmpdir(), "icons-"));
  for (const file of ["already.png", "bad.png", "fresh.png", "has space.png", "notes.txt"]) writeFileSync(join(folder, file), "");
  const created: string[] = [];
  const emoji = (name: string) => ({ name, toString: () => `<:${name}:1>` });
  const application = {
    emojis: {
      fetch: async () => new Map([["1", emoji("already")]]),
      create: async ({ name }: { name: string }) => {
        if (name === "bad") throw new Error("Invalid image");
        created.push(name);
        return emoji(name);
      },
    },
  } as unknown as ClientApplication;

  await loadIcons(application);
  assert.equal(await uploadIcons(application, folder), 1);
  assert.deepEqual(created, ["fresh"]);
  assert.equal(icon("already", "x"), "<:already:1>");
  assert.equal(icon("bad", "x"), "x");
  assert.equal(await uploadIcons(application, join(folder, "missing")), 0);
  rmSync(folder, { recursive: true });
});
