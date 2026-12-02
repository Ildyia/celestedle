# Celestedle

A daily Wordle-inspired guessing game based on the video game **Celeste**.

Each day, a secret element or entity from Celeste is picked for all players. Your goal is to deduce what it is in as few attempts as possible. With each attempt, you receive clues based on its attributes (type, chapters, colour and shape) to guide you toward the correct answer.

## Features

- **Celeste-style menus**: a title screen with the mountain under a sky that follows your time of day, save tickets for profiles, a chapter-select screen for the games (A-Side = Normal, B-Side = Hard), a journal with your progress and every ranking, and an end-of-climb screen.
- **Two games and duels**: Celestedle (guess the entity) and Connections (sort 16 entities into 4 groups, open according to the admin's access setting), plus Celestedle duels in public or private rooms.
- **Modern or Classic**: the game pages show just the game with a pause menu (Esc); the original full page is still one option away.

- **Daily Challenges**: a new secret Celeste entity every day at midnight (Europe/Paris timezone).
- **Hard Mode**: its own daily word, 1 hint, 8 tries, 5 minutes, no suggestions, and every guess must fit the clues you already found.
- **Detailed Attributes**: compare your guesses on **Type**, **Chapter**, **Colour** and **Shape**.
- **Hints**: *Opposite*, *Secret Info* and *1 Truth & 2 Lies*.
- **Profiles**: name, avatar and colour, personal stats and streaks for each game, and a recovery code to play on several devices.
- **Leaderboards**: a daily ranking per mode; weekly (points summed) and all-time (smoothed average) rankings combining every mode, each game scored 0–100 against that day's players.
- **Custom Synonyms**: create your own shortcuts for element names.
- **Community Statistics**: compare your scores with the other players of the day.
- **Bug Reporting**: report a mistake from the game, or vote for an existing report; reports are mirrored on Discord.

## Development

Requires Node.js 22 or later.

```bash
npm install
npm start          # http://localhost:3000
npm test           # node:test suite
npm run lint
```

Useful environment variables (`.env`):

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP port (default 3000) |
| `DATA_DIR` | Folder for the SQLite database and v1 JSON files (default `data/`) |
| `RANDOM_SEED` | Seed of the daily word draw |
| `ADMIN_PASSWORD` or `ADMIN_PASSWORD_HASH` | Used once to make a player profile the site owner (in clear or as a bcrypt hash) |
| `DISCORD_BOT_TOKEN` | Enables the Discord bot (bug reports, midnight recap, mailbox, reminders, chapter roles) |
| `DISCORD_MAIL_CHANNEL_ID`, `DISCORD_PATCH_CHANNEL_ID`, `DISCORD_POLL_CHANNEL_ID` (and `…_ROLE_ID`) | Where announcements, patch notes and polls are posted (and which role they ping) until the bot's `/setup-mail` sets them; patch notes and polls fall back to the announcements channel |
| `CORS_ORIGINS` | Extra allowed origins, comma separated |
| `PERMANENT_OWNER_TOKEN` | Beta only: recovery code of a profile recreated as owner at startup (16+ characters) |
| `PERMANENT_OWNER_NAME` | Name of that profile (default `Amélia`) |
| `CONNECTIONS_ACCESS` | Who can play Connections until the admin changes it: `staff`, `playtest` or `public` (default) |
| `CONNECTIONS_CSIDE_ACCESS` | Who can play the Connections C-Side (grids made only of tags) until the admin changes it: `staff`, `playtest` (default), `public` or `closed` |
| `CHALLENGE_ACCESS` | Who can play the Daily Challenge until the admin changes it: `staff`, `playtest` (default), `public` or `closed` |

The home page is the Celeste-style menu (`index.html`); the main game is `celestedle.html`. See `REDESIGN.md` for how the menus and the Modern interface are built, and `docs/GUIDE.md` for the project tour (in French).

Elements live in `db.json` (attributes), `public/assets/entities/mapping.json` (sprites) and `aliases.json` (official synonyms). They are copied into the database at startup, except elements edited from the admin page.

## Community & Support

Join our official Discord server to share your daily scores, report bugs, discuss strategies, and stay updated with the latest features:

👉 [Join the Celestedle Discord](https://discord.gg/3yqgMbuMbX)

## Contributing

Celestedle is an open project built by and for Celeste fans! If you encounter any bugs, have suggestions for new attributes, or want to contribute (especially for entity visuals and artwork), feel free to join our Discord server or open an issue.
