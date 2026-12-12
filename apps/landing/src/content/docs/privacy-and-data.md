---
title: Privacy and data
description: Where Flux keeps your library, what optional services it contacts, and what it never uploads.
group: Help
order: 13
lede: Your video stays on your hardware. Flux does not upload your library or require a vendor account.
---

The server keeps its database, artwork cache, prepared files and logs in its data directory:

- macOS: `~/Library/Application Support/Flux`
- Linux: `~/.local/share/flux`

## Optional lookups

- TMDB provides metadata and artwork when online metadata is enabled.
- OpenSubtitles is contacted only when you search for subtitles.
- The community skip-marker service is contacted when that feature is enabled.
- Pebbly sync is optional and off until you connect it in Settings.

You can run the server without internet access. Metadata and subtitles will be limited, but local playback, browsing and streaming still work.

## Backups

Stop the server before copying the database. Use SQLite's backup command for a consistent copy of a live library:

```sh
sqlite3 "$DATA_DIR/library.sqlite" ".backup '$BACKUP_DIR/library.sqlite'"
```

Copy `config.json` and the `artwork/`, `optimized/`, and `trickplay/` folders with the backup if you want to avoid downloading and preparing media again.
