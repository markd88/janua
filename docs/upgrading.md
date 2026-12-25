# Upgrading

Nothing upgrades by itself. You decide when, and you can go back if you made a backup first.

- [Upgrade](#upgrade)
- [Check the version](#check-the-version)
- [Go back](#go-back)
- [Janua says that the database is from a newer or different version](#janua-says-that-the-database-is-from-a-newer-or-different-version)
- [From source](#from-source)
- [From 0.2.0 to 0.3.0](#from-020-to-030)
- [Before 0.2.0](#before-020)

Run the commands in the folder of Janua, on the machine that it runs on.

## Upgrade

1. **Read the [changelog](../CHANGELOG.md)**: `What you must do` of each version after yours.

2. **Back up.** [Download a backup](backup-and-restore.md#download-a-backup), note the version that made it, and copy `.env` and the folder `config`. A new version can change the database when it starts, and that cannot be undone. The backup is the only way back.

3. **Update the folder**, so that `docker-compose.yml` fits the new version:

   ```bash
   git pull --ff-only
   ```

4. **Get the new image and start it.** If `.env` has a `JANUA_VERSION`, change it to the version that you want first, or remove it to get the latest.

   ```bash
   docker compose pull && docker compose up -d --no-build
   ```

   If the pull fails, nothing has changed, and Janua goes on running as before. If it says `denied` or `not found`, there is no such image that you can get: check `JANUA_VERSION`, or [build from source](#from-source).

5. [**Check the version**](#check-the-version), and look at your leads.

Instead of steps 3 and 4, you can run `./scripts/quickstart.sh` again, if you installed Janua with it. It offers to update the folder, pulls the image, and keeps your settings. If it cannot pull, it says so and what it starts instead.

## Check the version

It is at the foot of the sidebar in the Admin, such as `Version 0.3.0`. If the sidebar is folded, unfold it. The log has it too, at each start:

```bash
docker compose logs app | grep "Janua .* is ready"
```

`(built from source)` after the number means that this is not a published image. Its code can differ from the version with that number.

## Go back

An older version does not know what a newer one has changed in the database. So you need the backup from before the upgrade, or an older one from the version that you go back to.

**What came in since that backup is lost.** Open the `Lead Inbox` first and click `Export CSV`, to keep the leads.

1. **Put the backup in place.** Do steps 1 to 3 of [Replace the database](backup-and-restore.md#replace-the-database), which stop Janua, move the current database away and copy the backup. Leave out step 4, because that would start the newer version.

2. **Say which version you want**, in `.env`, without a `v`:

   ```bash
   JANUA_VERSION=0.2.0
   ```

3. **Get that version and start it**, with the same number in the command:

   ```bash
   docker pull ghcr.io/markd88/janua:0.2.0 && docker compose up -d --no-build
   ```

   Use this command as it is. After a pull that failed, `docker compose up -d` alone would build the code in this folder, which is the newer one, and give it the name of the old version. It would then update the database that you have just restored.

4. [**Check the version**](#check-the-version).

If the new version made you change `.env` or `config/agent-config.json`, put your copies of them back before step 2.

The number in `.env` stays until you change it. To upgrade again later, change or remove it.

## Janua says that the database is from a newer or different version

Janua stops at the start, and `docker compose logs app` has a line such as this:

```text
Database error: The database /app/data/janua.db was made by a newer or different version of Janua. Start the version that last used it, or one that is based on it, or restore a backup from before the upgrade; see docs/upgrading.md. The database has 10 migrations, and Janua 0.2.0 knows 6.
```

It has not changed anything. This happens when you start an older version than before, or the original Janua after a fork with changes to the database of its own. It also happens when you ran the newest code from source and then pulled the last release. Do one of these:

- **Go on with the newer version:** remove `JANUA_VERSION` from `.env`, or set it to the newer version, and do step 4 of [Upgrade](#upgrade). If you ran it from source, [build it again](#from-source).
- **Stay with the older version:** [go back](#go-back) with a backup.

## From source

If you run your own changes, a fork or the newest code, build the image instead of pulling it. Upgrade as above, but with this in place of step 4:

```bash
docker compose up -d --build
```

Remove `JANUA_VERSION` from `.env` before, or the build gets the name of a version that it is not. For a fork, put its name into `docker-compose.yml` and `scripts/quickstart.sh`: the comments there say where.

The build and the published image have the same name on your machine. So `docker compose pull` replaces your build, and the next `docker compose up -d` starts the published version. To change from source to the published image, that is all you have to do. If the code you ran was newer than the last release, that release can [refuse the database](#janua-says-that-the-database-is-from-a-newer-or-different-version).

## From 0.2.0 to 0.3.0

[The changelog](../CHANGELOG.md#030-2026-12-25) has everything that is new. No setting has changed. Back up first: 0.2.0 refuses a database that 0.3.0 has used. This is what you see after the upgrade:

- **Two new pages in the Admin**, `Activity` and `System`, under `Monitor`: see [Using Janua](using-janua.md#see-how-the-chat-is-used). Conversations, leads, lead forms and failed requests that 0.2.0 has counted are there at once. What visitors ask about, questions without an answer, the reasons of failed requests and the times of answers begin with 0.3.0. For a failed delivery from before, the attempts and the time are `Not known`.
- **The database gets three new tables** and two new columns for leads, at the first start. Nothing that is there is changed or removed, with one exception: very early versions, from before 0.2.0, could store the raw text of an error with a lead that was not sent, and it can hold your address for leads. The first start removes such texts and then writes the whole file anew, once, also if there were none. This needs free space of about twice the database's size. When the log has a line with `database.rewritten`, no new backup holds these texts; until then, a backup may. If it has `database.rewrite_failed` instead, usually because the disk is full, Janua works all the same and tries again at every start: make space and restart it. Backups from before the upgrade still hold the texts: delete them, or keep them secret. If one has left your hands, make a new address in Slack or Discord and remove the old one there.
- **Janua now stores questions without an answer** for 30 days, also those that the assistant turned away as not about your business: see [what it stores](using-janua.md#what-janua-stores-of-a-question).
- **The chat widget no longer asks again when an answer fails after its first words.** The visitor sees at once that the assistant cannot answer, with the form.
- **Most deleted text is now overwritten in the database file at once** (SQLite's `secure_delete`). That is no guarantee: some can stay in the file, in `janua.db-wal` and in backups for a while. What you deleted before the upgrade is gone from the file once it was written anew, as above.

### Every answer fails after the upgrade

This can happen if you use a service other than OpenAI through `OPENAI_BASE_URL`. Since 0.3.0, Janua takes an answer for complete only if the service marks its end, with `[DONE]` or a `finish_reason`, because otherwise an answer that broke off looked like a whole one. A service that never marks the end worked with 0.2.0 and does not work now. You recognise it by all of these:

- In the chat, the answer appears and is then replaced by "I'm not able to answer that right now". With some services no text appears before that: those that separate the events of a stream by single line breaks instead of empty lines, that send plain JSON instead of a stream, or that send an empty `error: {}` with each piece. The visitor then sees only the dots while the widget tries up to three more times, 5 seconds apart, and after that the same sentence.
- On the page `System`, `Failed requests` grows with every message, with "Another error".
- The log has lines with `chat.error` and `LlmStreamError`: `docker compose logs app`.

Use a newer version of that service or another one, or [go back](#go-back) and [tell us](https://github.com/markd88/janua/issues) which service it is. If only some answers fail in this way, the service breaks them off, and nothing is wrong with the upgrade.

## Before 0.2.0

**Upgrading from a version before 0.2.0:** [the changelog](../CHANGELOG.md#020-2026-12-24) has much to check, because many settings have moved. These versions may have no page `Backup`: then [back up by hand](backup-and-restore.md#back-up-by-hand). A database from before the first migration cannot be opened. Janua says at the start that it `was created by an earlier version of Janua and cannot be upgraded`, and what to do.

**Going back to one:** there are no published images from before 0.2.0. You need the commit that you ran then, and a backup from it:

```bash
git checkout <commit>
docker compose up -d --build
```

Put the backup in place first, as in step 1 of [Go back](#go-back). These versions do not notice a newer database: they start with it, and can then fail or store something wrong.
