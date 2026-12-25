# Backup and restore

Janua stores everything in one SQLite database, `data/janua.db`: leads, conversations, questions without an answer, business knowledge, the settings from the Admin, and the Admin's sign-in data.

**A backup holds secrets.** It is not encrypted. Whoever has the file can read your visitors' names, contact details and messages, and the address that new leads are sent to. It also has the hash of the Admin password. It can still contain leads that you deleted recently, although the Admin no longer shows them. Keep it like a password: not in a shared folder, and not in an email.

## When to back up

- Before every [upgrade](upgrading.md) of Janua.
- Regularly, as often as you can afford to lose what came in since the last one. Janua does not make backups by itself.
- Keep a copy on another machine. A backup on the same disk is lost together with it.

## Download a backup

In Admin, open `Backup` and click `Download backup`. Janua goes on working meanwhile. Your browser saves a file such as `janua-backup-20260304-050607.db` on your own computer, with the date and time in UTC.

The file's name does not say which version of Janua made the backup, and [the version matters when you restore](#restore-into-another-version). So note it with the file, or add it to the file's name. It is at the foot of the sidebar in the Admin. If it says `(built from source)`, the number alone is not exact. This shows the rest, in the folder of Janua, if you run it before you update:

```bash
git log -1 --format=%h
```

Only one backup can be made at a time. A download that you pause counts too, until you cancel it or it ends by itself after about 5 minutes. If your browser reports that a download failed, start it again.

Until the download is complete, the server needs free space for a second copy of the database, in `data`. If there is not enough, the download fails, and the log has a line with `backup.failed`. To see the log:

```bash
docker compose --profile ollama logs app
```

### What else to keep

The backup is only the database. Copy these from the folder of Janua too, if you have them. They hold secrets as well:

- `.env`
- `config/agent-config.json`
- `data/admin-key`, a file with the Admin API key, which most installations do not have

If Janua is on a server, `scp` copies a file from there. Run it on your own computer, with your own user name, server and folder of Janua:

```bash
scp you@server.example.com:janua/.env janua.env
```

## Before you use the commands below

Run them in the folder of Janua, on the machine that Janua runs on. On Linux, the files in `data` can belong to `root`. If you are not `root` there, open a shell that is. It stays in the same folder, and `exit` leaves it:

```bash
sudo -s
```

Some steps are one command over several lines. Copy all of its lines together. It stops at the first part that fails, so that nothing is overwritten.

## Back up by hand

If you cannot reach the Admin, copy the files.

1. Stop Janua:

   ```bash
   docker compose --profile ollama stop app
   ```

   Do not copy the files while Janua runs. It writes to them, so the copy can be a mix of old and new parts that does not open, or that lacks the latest leads. On macOS and Windows, opening the database with another program can also make requests to Janua fail.

2. Copy the database, with all files whose names start with `janua.db`, into a new folder:

   ```bash
   copy="janua-backup-by-hand-$(date +%Y%m%d-%H%M%S)" &&
     mkdir "$copy" &&
     cp data/janua.db* "$copy/" &&
     echo "Copied to $copy"
   ```

   Next to `janua.db` there can be `janua.db-wal`, also after Janua has stopped. It holds the latest changes, so a copy of `janua.db` alone would lack them.

   **The files of one copy belong together.** Keep them in their folder, and never put files of two copies into one. A `janua.db-wal` next to a `janua.db` from another time can damage the database. That is why each copy gets a folder of its own.

3. Start Janua again:

   ```bash
   docker compose --profile ollama start app
   ```

Move the folder to a safe place, and do not leave it in the folder of Janua. From a server, copy it to your own computer. Run this there, with the name that step 2 printed:

```bash
scp -r you@server.example.com:janua/janua-backup-by-hand-20260304-050607 .
```

Then delete it on the server:

```bash
rm -r janua-backup-by-hand-20260304-050607
```

[Note the version of Janua](#download-a-backup) with this backup too.

## Restore a backup

Restoring replaces everything in Janua with what is in the backup. What has come in since then is not in it. The steps keep the current database, so that you can [go back](#go-back-to-what-you-had). They also work on a new server where Janua has been installed and started once.

### Put the backup into the folder of Janua

A backup that you downloaded is on the computer with your browser, which may not be the one that Janua runs on.

- **Janua runs on a server:** run this on your own computer, not on the server. After the colon comes the folder of Janua, as seen from your home folder there, or its full path:

  ```bash
  scp ~/Downloads/janua-backup-20260304-050607.db you@server.example.com:janua/
  ```

  For a backup that you made by hand, copy its whole folder:

  ```bash
  scp -r janua-backup-by-hand-20260304-050607 you@server.example.com:janua/
  ```

  If this says `Permission denied` for the folder, leave out `janua/` but not the colon. The backup is then in your home folder on the server: move it from there into the folder of Janua.

- **Janua runs on this computer:** run this in the folder of Janua:

  ```bash
  cp ~/Downloads/janua-backup-20260304-050607.db .
  ```

  For a backup that you made by hand, copy its whole folder there, with `cp -r`.

### Replace the database

Run these in the folder of Janua: see [above](#before-you-use-the-commands-below).

1. Stop Janua:

   ```bash
   docker compose --profile ollama stop app
   ```

2. Move the current database away, into a new folder. This has to include `janua.db-wal` and `janua.db-shm`, if they are there: they belong to the old database and would damage the restored one.

   ```bash
   saved="data/before-restore-$(date +%Y%m%d-%H%M%S)" &&
     mkdir "$saved" &&
     mv data/janua.db* "$saved/" &&
     echo "Saved in $saved"
   ```

   Note the name that it prints. If it prints an error instead, do not go on to step 3 before you have solved it. Only if there is no `data/janua.db` any more, for example because you have done this step already, you can go on.

3. Put the backup in its place, with the name `janua.db`. For a file that you downloaded:

   ```bash
   cp janua-backup-20260304-050607.db data/janua.db
   ```

   For a backup that you made by hand, copy all files of its folder:

   ```bash
   cp janua-backup-by-hand-20260304-050607/janua.db* data/
   ```

   If this prints an error, correct the name and run it again before you start Janua. Without a database, Janua starts with a new, empty one.

4. Start Janua:

   ```bash
   docker compose --profile ollama start app
   ```

Then open the Admin and check that your leads and your business knowledge are there.

**If it was the wrong backup**, do steps 1 to 4 again with the right one. Step 2 makes another folder, so the database that you had at first stays in the folder with the earliest date.

When all is well, delete the folders `data/before-restore-…` and the backup in the folder of Janua, because they hold secrets. Keep the backup in your safe place.

```bash
rm -r data/before-restore-20260304-060708
rm janua-backup-20260304-050607.db
```

### Go back to what you had

The database from before the restore is in the folder that step 2 printed. This lists all such folders:

```bash
ls -d data/before-restore-*
```

If there is more than one, the earliest has the database from before the first restore, and each later one has what an earlier restore had put there.

Do steps 1 to 4 again, and in step 3 copy all files of that folder:

```bash
cp data/before-restore-20260304-060708/janua.db* data/
```

What has come in since the restore is then not in Janua, but in the folder that step 2 made this time.

### What to expect

- **Password:** the one that is set on the server now, in `.env` or `config/agent-config.json`, also if another one was set at the time of the backup. If none is set there, it is the one from the backup.
- **Who is signed in:** if the password is still the same as at the time of the backup, a browser that was signed in then, and has not signed out since, is signed in again. This lasts until 7 days after it signed in. To sign everyone out, set another password on the server, in the place where yours is set or else in `.env`, and let Janua read it: `docker compose up -d app` after a change in `.env`, `docker compose restart app` after one in `config/agent-config.json`. A restart with the same password signs nobody out.
- **Website:** on a new server, the code on your website has to point to its address. The `data-token` in it comes with the backup and stays the same.
- **Leads:** a lead that was still waiting to be sent to Slack, Discord or your webhook at the time of the backup is sent after the start. It can arrive a second time.

### Restore into another version

- **The same or a newer version of Janua** works. It updates the database when it starts. See the [changelog](../CHANGELOG.md) for exceptions. If you do not know which version made a backup, use the newest.
- **An older version does not.** It does not know the changes that a newer one has made to the database. From 0.2.0 on, it says so in the log and stops, and leaves the database as it is. Versions before 0.2.0 may start all the same, and then fail later or store something wrong. [Going back to an older version](upgrading.md#go-back) takes a backup from before the upgrade.

## Without Docker Compose

The steps are the same. Stop and start Janua the way you run it, and use the path of your database if `JANUA_DB_PATH` or `JANUA_DATA_DIR` is set. With `pnpm dev`, the folder is `packages/api/data`.
