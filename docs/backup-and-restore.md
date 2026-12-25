# Backup and restore

Janua stores everything in one SQLite database, `data/janua.db`: leads, conversations, business knowledge, the settings from the Admin, and the Admin's sign-in data.

**A backup holds secrets.** It is not encrypted. Whoever has the file can read your visitors' names, contact details and messages, and the address that new leads are sent to. It also has the hash of the Admin password. Keep it like a password: not in a shared folder, and not in an email.

## When to back up

- Before every upgrade of Janua.
- Regularly, as often as you can afford to lose what came in since the last one. Janua does not make backups by itself.
- Keep a copy on another machine. A backup on the same disk is lost together with it.

## Download a backup

In Admin, open `Backup` and click `Download backup`. Janua goes on working meanwhile. You get a file such as `janua-backup-20260304-050607.db`, with the date and time in UTC.

Only one backup can be made at a time. If your browser reports that the download failed, try again in a minute. While a backup is made, the server needs free space for a second copy of the database, in `data/tmp`. If there is not enough, the download fails, and the log has a line with `backup.failed`. To see the log:

```bash
docker compose --profile ollama logs app
```

### What else to keep

The backup is only the database. Copy these from the folder of Janua too, if you have them. They hold secrets as well:

- `.env`
- `config/agent-config.json`
- `data/admin-key`, a file with the Admin API key, which most installations do not have

## Back up by hand

If you cannot reach the Admin, copy the files. Run the commands in the folder of Janua. On Linux, the files in `data` can belong to `root`: put `sudo` in front of `cp`, `mv` and `mkdir` then.

1. Stop Janua:

   ```bash
   docker compose --profile ollama stop app
   ```

   Do not copy the files while Janua runs. It writes to them, so the copy can be a mix of old and new parts that does not open, or that lacks the latest leads. On macOS and Windows, opening the database with another program can also make requests to Janua fail.

2. Copy the database, with all files whose names start with `janua.db`:

   ```bash
   mkdir -p janua-backup
   cp data/janua.db* janua-backup/
   ```

   Next to `janua.db` there can be `janua.db-wal`, also after Janua has stopped. It holds the latest changes, so a copy of `janua.db` alone would lack them. Keep the files together.

3. Start Janua again:

   ```bash
   docker compose --profile ollama start app
   ```

Move the folder `janua-backup` to a safe place. Do not leave it in the folder of Janua.

## Restore a backup

Restoring replaces everything in Janua with what is in the backup. What has come in since then is not in it. The steps keep the current database, so that you can go back. They also work on a new server where Janua has been installed and started once.

Run the commands in the folder of Janua, with `sudo` where the files belong to `root`.

1. Stop Janua:

   ```bash
   docker compose --profile ollama stop app
   ```

2. Move the current database away. This has to include `janua.db-wal` and `janua.db-shm`, if they are there: they belong to the old database and would damage the restored one.

   ```bash
   mkdir data/before-restore
   mv data/janua.db* data/before-restore/
   ```

3. Put the backup in its place, with the name `janua.db`. For a file that you downloaded, with its own name and folder:

   ```bash
   cp ~/Downloads/janua-backup-20260304-050607.db data/janua.db
   ```

   For files that you copied by hand, copy all of them:

   ```bash
   cp janua-backup/janua.db* data/
   ```

4. Start Janua:

   ```bash
   docker compose --profile ollama start app
   ```

Then open the Admin and check that your leads and your business knowledge are there. When all is well, delete `data/before-restore`: it holds the same secrets as a backup.

What to expect:

- **Password:** the one that is set on the server now, in `.env` or `config/agent-config.json`, also if another one was set at the time of the backup. If none is set there, it is the one from the backup.
- **Website:** on a new server, the code on your website has to point to its address. The `data-token` in it comes with the backup and stays the same.
- **Leads:** a lead that was still waiting to be sent to Slack, Discord or your webhook at the time of the backup is sent after the start. It can arrive a second time.

### Restore into another version

- **The same or a newer version of Janua** works. It updates the database when it starts. See the [changelog](../CHANGELOG.md) for exceptions.
- **An older version does not.** It does not know the changes that a newer one has made to the database. To go back to an older version, use a backup from before the upgrade.

## Without Docker Compose

The steps are the same. Stop and start Janua the way you run it, and use the path of your database if `JANUA_DB_PATH` or `JANUA_DATA_DIR` is set. With `pnpm dev`, the folder is `packages/api/data`.
