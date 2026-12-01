# reactionBot

A Discord bot for a group chat that has opinions. It moves social media links to a dedicated channel
rewritten so they actually embed, keeps per-server counters for swears and slurs, reacts to phrases,
and answers people who ping it. It can also sit in a voice channel and play a sound bite when it
hears a word.

## Features

- **Media links** - TikTok, Twitter/X, Instagram, Reddit, Bluesky, Threads, Tumblr and Facebook
  links get a Yes/Copy/No prompt, then move to the media channel rewritten to an embed-friendly
  frontend, with a pointer left behind. With no media channel set, they're rewritten in the channel
  they were posted in instead. Authors can edit or delete a moved post by right-clicking it.
- **Tracking junk** - `?utm_...` and `fbclid` tails are stripped on the way through. Functional
  parameters are left alone.
- **Trackers** - per-server counters for swears and slurs, with global leaderboards across every
  server and a targeted-group breakdown. Words said in a voice channel the bot is listening in count
  the same as typed ones.
- **Reactions and replies** - phrase reactions, spell-out reactions in letter emojis, a flag for
  each country named (up to 10 per message), and GIF or text replies to slurs.
- **Mention comebacks** - ping the bot, get a playground insult back.
- **"Define your terms"** - words with an innocent second meaning earn a button prompt asking which
  was meant, and the bot posts that definition.
- **Voice sound bites** - the bot listens in voice channels, transcribes locally with Moonshine (or
  Whisper), and plays a clip when it hears a trigger word.
- **Entrances** - a configured member gets a clip played as they join voice, and a video or message
  posted in a text channel the first time the bot hears them speak. Once a day each.

Replies are rate-limited per person, capped server-wide (1 per 2 minutes by default, changed with
`/calmdown limit`), and go quiet during calm mode. Reactions and counting carry on regardless.

## Setup

Needs Node.js 24 and a Discord application with a bot token, the `bot` and `applications.commands`
scopes, and the message content intent enabled.

```sh
git clone https://github.com/wobkobi/reactionBot.git
cd reactionBot
cp .env.example .env   # BOT_TOKEN and CLIENT_ID
npm ci
npm start              # or: npm run dev
```

Configuration and per-server data live in `data/`, as JSON, relative to the working directory. Word
lists, replies, voice triggers and entrances are all hand-edited files, picked up without a restart.
See [data/readme.md](data/readme.md) for every file and its format.

`data/global/words.json` is gitignored because it contains the slur list, so bring your own on a
fresh deploy.

### Docker

```sh
cp .env.example .env
mkdir -p data/sounds
chown -R 1000:1000 ./data
docker compose up -d --build
```

Logs go to `docker compose logs -f`, timestamped, with warnings and errors on stderr so they can be
read on their own. `LOG_LEVEL` defaults to `info`. `LOG_LEVEL=debug` adds the per-utterance voice
decisions - each transcription, and why a clip did not play - which is the thing to turn on while
chasing a misfire and off again after, since a busy call floods the log with it. Whatever the level,
every transcript that matched a trigger goes to that server's `voice_triggers.csv`.
`LOG_FORMAT=json` switches to one JSON object per line for a collector.

The image sets `ONNXRUNTIME_NODE_INSTALL=skip`. Without it, the speech recognition package downloads
a CUDA execution provider on linux/x64 that nothing here uses, since transcription runs on the CPU.

`data/` must be a volume: it holds the configuration, the counters, the sound clips and the speech
model cache. The image is Debian-based because the speech recognition library ships no musl build,
so voice silently fails to load on Alpine.

On **TrueNAS SCALE 24.10+**, paste [deploy/truenas.yaml](deploy/truenas.yaml) into Apps > Discover
Apps > Install via YAML. Its header comment has the dataset setup, which matters: create the dataset
with a POSIX ACL, or the bot cannot write its own config.

**Updating.** Merging to `main` builds and pushes `ghcr.io/wobkobi/reactionbot`, tagged `latest`,
the version, and the commit. Nothing pulls it on its own - a tag is not a subscription - so the
deploy updates when the container is restarted, which re-pulls because `pull_policy: always` is set.
The `environment` line in the boot log names the version and the commit it was built from, so a
restart that quietly kept the old image can be told apart from one that took the new one. Pin the
version tag instead of `latest` if you would rather choose when that happens, and to have something
to roll back to.

Config is not code: `words.json`, `sounds.json` and the clips are read from the volume and picked up
without a restart, and the speech model cache survives an update rather than downloading again.

Voice wants roughly 1 GB and 2 cores. The default model is `moonshine-base`, chosen for how quickly
a clip arrives after the word: it transcribes a chunk of speech in about 150ms where Whisper takes
400ms. `VOICE_MODEL=onnx-community/moonshine-tiny-ONNX` is twice as fast but mishears more words
said on their own. `VOICE_MODEL=Xenova/whisper-tiny.en` or `Xenova/whisper-base.en` switches to
Whisper, which wants 4 GB and 4 cores; base.en mishears less at about 400ms more delay. Without
voice the bot is happy in a few hundred MB. On a host shared with other apps, cap it with `cpus:` in
the compose file: the transcriber sizes its threads to the cap and leaves one CPU of it for the rest
of the bot.

## Commands

Admin commands need the bot owner (`YOUR_ID`), the server owner, or Manage Server. They are visible
to everyone in the slash-command picker and refuse anyone else; `/help` lists only what you can
actually run, marking admin entries 🔒.

### Media

| Command                                                | What it does                                                  |
| ------------------------------------------------------ | ------------------------------------------------------------- |
| `/setmediachannel [channel]`                           | Where media links get reposted; empty clears it (admin)       |
| `/setdelay instant\|countdown\|ask`                    | How links get moved by default (admin)                        |
| `/setdelay members`                                    | What members may set for themselves (admin)                   |
| `/mydelay instant\|countdown\|ask\|never\|show\|reset` | The same, for your own links only                             |
| `/calmdown start\|stop\|auto\|limit`                   | Pause or cap replies; reactions and counting continue (admin) |
| `/fix <text>`                                          | Post your text with its links fixed; works in DMs too         |
| `/help`                                                | List the commands you can run                                 |

Right-click a moved post or its pointer, then **Apps > Edit post** or **Delete post**. Author only.

Right-click any message, then **Apps > Fix links** to reply with its links rewritten to embeddable
mirrors, or send your own with **`/fix <text>`**, which posts your text with its links fixed. Add
the bot to your own account (Developer Portal > Installation > User Install) and both work in DMs,
group DMs and servers the bot isn't in, where it can't read messages on its own.

On an X, Bluesky or TikTok post, **Edit post** also has dropdowns for how the link embeds. X and
Bluesky: full embed, media only, text only, combined images, direct media or old embed, plus English
translation on or off. TikTok: video only, with caption or full embed, plus high quality on or off
(some devices can't play it).

### Trackers and replies

| Command                                  | What it does                                           |
| ---------------------------------------- | ------------------------------------------------------ |
| `/swears count\|top\|words\|nuke`        | Swear counters (`nuke` is admin)                       |
| `/slurs count\|top\|words\|groups\|nuke` | Slur counters and group breakdown (`nuke` is admin)    |
| `/gif add\|list\|remove`                 | Manage the GIFs the bot replies with; open to everyone |

`/gif` entries are shared across every server and are live from the next message.

### Voice

| Command             | What it does                                                           |
| ------------------- | ---------------------------------------------------------------------- |
| `/autojoin on\|off` | Whether the bot joins calls on its own (admin)                         |
| `/voice status`     | Autojoin state, channel, model, decoder and trigger count (admin)      |
| `/voice check`      | Report any sound config that does not resolve (admin)                  |
| `/kick`             | Throw the bot out of your call; a tug of war gets settled by coin toss |
| `/join`             | Bring the bot into your own call, autojoin or not                      |

With autojoin on it joins any channel with people in it and leaves when they go. Speech is
transcribed in short chunks as it arrives, so a word inside a long sentence fires about a second
after it is said rather than after the sentence ends. Several trigger words can share one clip pool,
and a trigger fires only on the words it lists, so ordinary speech does not set it off.

## Development

```sh
npm run dev        # watch mode
npm run lint       # ESLint, type-aware, autofix
npm run format     # Prettier
npm run smoke      # offline test suite, no token needed
npm run typecheck
```

Set `DEV_GUILD_ID` in `.env` to confine a dev instance to one server. Only honoured under
`npm run dev`. Pre-commit runs lint-staged and typecheck; pre-push runs lint, build and the smoke
test.

## License

MIT
