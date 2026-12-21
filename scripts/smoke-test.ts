// scripts/smoke-test.ts

// No-Discord smoke test: exercises the logic that would otherwise need a live
// bot - command loading, link matching and rewriting, repost content, grace
// timing - then prints a results table. Runs in pre-push and CI, no token.
//
//   npx tsx scripts/smoke-test.ts [--verbose]   # --verbose echoes every check

import { data as autoJoin } from "@/commands/autojoin";
import { data as calmDown } from "@/commands/calmdown";
import { data as deletePost } from "@/commands/deletepost";
import { data as editPost } from "@/commands/editpost";
import { buildListLines } from "@/commands/gif";
import { buildHelpFields } from "@/commands/help";
import { data as joinCommand, mayJoin } from "@/commands/join";
import { data as kickCommand, mayKick } from "@/commands/kick";
import { data as myDelay, resolvePref } from "@/commands/mydelay";
import { mergePersonal, resolveDelay, data as setDelay } from "@/commands/setdelay";
import { missingMediaPermissions, data as setMediaChannel } from "@/commands/setmediachannel";
import { data as slursCommand } from "@/commands/slurs";
import { data as swearsCommand } from "@/commands/swears";
import { data as voiceCommand } from "@/commands/voice";
import { isApproved, requestChoice } from "@/media/approval";
import { type DeletionLogEntry, pruneDeletionLog } from "@/media/audit";
import { findUrls, stripTracking } from "@/media/cleanTracking";
import {
  declaredMedia,
  facebedProblem,
  type FetchLike,
  mirrorProblem,
  pickInstagramFrontend,
  resolveInstagramShare,
} from "@/media/embedCheck";
import { buildStyledUrl, findStyledLink } from "@/media/embedStyle";
import {
  buildFacebookEmbed,
  fetchFacebookPreview,
  parseFacebookPreview,
} from "@/media/facebookPreview";
import { applyFixedLinks, hasFixableLinks } from "@/media/fixLinks";
import {
  CAPTION_MAX_CHARS,
  decodeEntities,
  fetchInstagramCaption,
  formatCaption,
  parseInstagramMeta,
  tidyCaption,
} from "@/media/instagramCaption";
import { matchAny } from "@/media/match";
import {
  closeOpenPrompts,
  markOwnDeletion,
  OPEN_PROMPTS_FILE,
  stopPromptForSource,
  sweepStalePrompts,
  trackPrompt,
} from "@/media/openPrompts";
import { clampPref, clearPref, loadPref, savePref } from "@/media/prefs";
import {
  blocksRetry,
  buildMovedContent,
  buildPointerContent,
  collectMentions,
  repostWithOptionalStub,
} from "@/media/repost";
import { handleDeletePostCommand } from "@/media/repostActions";
import { findRepostForMessage, getRepost, removeRepost, saveRepost } from "@/media/repostStore";
import { resolvePlanFor } from "@/media/settings";
import { buildTransformedUrl, instagramPath, rewriteContent } from "@/media/transform";
import { ApprovalPlan, MediaSettings } from "@/media/types";
import { buildFailureNotice, cleanPromptText, promptButtons } from "@/media/workflow";
import { isFreshEdit } from "@/onMessage";
import { checkReplyLimit } from "@/tracking/calm";
import { trackerCommand } from "@/tracking/commands";
import { countryFlags, flagFor, MAX_FLAGS } from "@/tracking/countries";
import {
  compileEntries,
  DEFINITIONS_FILE,
  type DefinitionsConfig,
  matchEntry,
  MAX_OPTIONS,
  MAX_PROMPT_MS,
  MIN_PROMPT_MS,
  PROMPT_GRACE_MULTIPLIER,
  promptWindow,
  readDefinitions,
} from "@/tracking/definitions";
import {
  aggregateByCategory,
  countMatches,
  findMatches,
  type FoundMatch,
  listedIn,
  wordToPattern,
} from "@/tracking/detect";
import {
  addGif,
  GifResult,
  isValidGifUrl,
  listCategories,
  listGifs,
  MAX_PER_CATEGORY,
  RawResponsesFile,
  removeGif,
} from "@/tracking/gifs";
import { INSULTS_FILE, mentionsBot, readInsults } from "@/tracking/mention";
import { galleryCodes, galleryExists, galleryLink, isGalleryReply } from "@/tracking/nhentai";
import {
  chooseReply,
  fillPlaceholders,
  poolFor,
  RESPONSE_COOLDOWN_MS,
  RESPONSE_SPAM_THRESHOLD,
} from "@/tracking/responses";
import {
  getTopUsers,
  getTopWords,
  getUserTotal,
  incrementCounts,
  rankUsers,
  readStores,
} from "@/tracking/store";
import { phraseToEmojis, resolveReactions } from "@/tracking/track";
import { SLURS, SWEARS } from "@/tracking/trackers";
import { loadWords, WORDS_FILE } from "@/tracking/words";
import { dataFilePath } from "@/utils/file";
import { parseJsonc } from "@/utils/jsonc";
import { createLogger, nameGuilds, seconds } from "@/utils/log";
import { ADMIN_COMMANDS, ADMIN_SUBCOMMANDS, isAdmin, needsAdmin } from "@/utils/permissions";
import { recordReply, takeReplies } from "@/utils/replyStore";
import { respond } from "@/utils/respond";
import { pruneByKeyAge, snowflakeTime } from "@/utils/retention";
import { GUILD_README, seedGuildData, TEMPLATE_SUFFIX } from "@/utils/seedGuild";
import { findVersion, shortCommit } from "@/utils/version";
import {
  downsampleToMono16k,
  isSilenceFrame,
  LEVEL_WINDOW_SAMPLES,
  loudestWindowRms,
  MIN_UTTERANCE_SAMPLES,
  pcmToInt16,
  rms,
  SILENCE_RMS,
  TARGET_RATE,
  utteranceVerdict,
} from "@/voice/audio";
import {
  CONTEST_COOLDOWN_MS,
  CONTEST_THRESHOLD,
  CONTEST_WINDOW_MS,
  contestVerdict,
  pickChannel,
  REJOIN_COOLDOWN_MS,
  VOICE_SWEEP_INTERVAL_MS,
} from "@/voice/autojoin";
import { entranceFor, localDay, resolveEntranceFile } from "@/voice/entrance";
import { clipVerdict, POOL_CLIP_COOLDOWN_MS, poolCooldownMs } from "@/voice/playback";
import { waitForVoiceLeave, weighMatches } from "@/voice/session";
import {
  AMBIENT_FLOOR_MS,
  AMBIENT_MAX_MS,
  type CompiledSounds,
  type CompiledTrigger,
  compileSounds,
  DEFAULT_COUNT_CONFIDENCE,
  DEFAULT_MIN_CONFIDENCE,
  hasSomethingToPlay,
  isIgnoredTranscript,
  matchedWords,
  matchTriggers,
  nextAmbientDelay,
  pickOne,
  poolKey,
  safeClipName,
  type SoundsConfig,
} from "@/voice/sounds";
import { scoreSpoken, SEAM_WORDS, startRun, stitchCounts, weighFound } from "@/voice/spokenWords";
import {
  enqueueBounded,
  isStale,
  matchConfidence,
  resolveWorkerPath,
  STT_JOB_TTL_MS,
  sttThreads,
} from "@/voice/stt";
import type { HeardWord } from "@/voice/sttTypes";
import {
  AMBIENT_LUFS,
  cachedOggPath,
  detectOpusContainer,
  ffmpegArgs,
  oggDurationMs,
  TRIGGER_LUFS,
} from "@/voice/transcode";
import {
  csvField,
  csvRow,
  recordTrigger,
  TRIGGER_LOG_FILE,
  TRIGGER_LOG_HEADER,
  type TriggerRecord,
} from "@/voice/triggerLog";
import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  type ChatInputCommandInteraction,
  type Client,
  type GuildTextBasedChannel,
  type InteractionReplyOptions,
  type Message,
  type MessageContextMenuCommandInteraction,
  MessageFlags,
  PermissionFlagsBits,
  PermissionsBitField,
  type RepliableInteraction,
} from "discord.js";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/* ------------------------------------------------------------------ types */

interface CheckResult {
  /** Section the check belongs to (e.g. "transforms"). */
  group: string;
  /** Human-readable description of the assertion. */
  name: string;
  /** Whether the assertion held. */
  status: "pass" | "fail";
}

/* --------------------------------------------------------------- constants */

/** Repository root, derived from this file's location. */
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const GREEN = "\x1b[32m";
const RED = "\x1b[31m";
const DIM = "\x1b[2m";
const RESET = "\x1b[0m";

/* ---------------------------------------------------------------- helpers */

/**
 * Parses `--flag` CLI arguments.
 * @returns Parsed flags.
 */
function parseArgs(): { verbose: boolean } {
  return { verbose: process.argv.slice(2).includes("--verbose") };
}

const { verbose } = parseArgs();
const results: CheckResult[] = [];

/**
 * Records the outcome of a single assertion, echoing it live when --verbose is
 * set or when it fails.
 * @param group - Section the check belongs to.
 * @param name - Human-readable description of the check.
 * @param pass - Whether the assertion held.
 */
function check(group: string, name: string, pass: boolean): void {
  results.push({ group, name, status: pass ? "pass" : "fail" });
  if (verbose || !pass) {
    const icon = pass ? `${GREEN}✓${RESET}` : `${RED}✗${RESET}`;
    console.log(`  ${icon} ${DIM}${group}${RESET} ${name}`);
  }
}

/* ----------------------------------------------------------------- checks */

/**
 * Verifies every module in src/commands exports a valid slash-command
 * definition (a builder with toJSON plus an execute function), matching what
 * the loader in src/index.ts requires.
 * @returns A promise that resolves once all command modules are checked.
 */
async function checkCommandsLoad(): Promise<void> {
  const dir = path.join(ROOT, "src", "commands");
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));
  check("commands", "command files found", files.length > 0);
  for (const file of files) {
    const url = pathToFileURL(path.join(dir, file)).href;
    const mod = (await import(url)) as {
      data?: { toJSON?: unknown };
      execute?: unknown;
    };
    const ok = typeof mod.data?.toJSON === "function" && typeof mod.execute === "function";
    check("commands", `${file} exports data + execute`, ok);
  }
  checkTrackerCommands();
}

/**
 * Verifies both tracker commands come out of the shared builder with the same
 * core subcommands, an autocompleting `word` option on `top`, and whatever they
 * add of their own (`/slurs groups`).
 */
function checkTrackerCommands(): void {
  for (const tracker of [SWEARS, SLURS]) {
    const json = trackerCommand(tracker).toJSON();
    const subs = json.options ?? [];
    check(
      "commands",
      `/${tracker.name} builds the shared subcommands`,
      json.name === tracker.name &&
        ["count", "top", "words", "nuke"].every((n) => subs.some((s) => s.name === n)),
    );
    const top = subs.find((s) => s.name === "top");
    const word = top && "options" in top ? top.options?.find((o) => o.name === "word") : undefined;
    check(
      "commands",
      `/${tracker.name} top autocompletes its word option`,
      Boolean(word && "autocomplete" in word && word.autocomplete),
    );
  }
  const slurSubs = slursCommand.toJSON().options ?? [];
  check(
    "commands",
    "/slurs keeps its own groups subcommand",
    slurSubs.some((s) => s.name === "groups"),
  );
}

/**
 * Verifies link detection and transformation: supported links map to the
 * expected embeddable frontend, while already-transformed links and Reddit
 * direct-media links are left untouched (no match).
 */
function checkLinkTransforms(): void {
  // [input, expected transformed URL]
  const transforms: Array<[string, string]> = [
    ["https://x.com/u/status/1", "https://fixupx.com/u/status/1/en"],
    ["https://x.com/u/status/1/", "https://fixupx.com/u/status/1/en"],
    ["https://x.com/u/status/1/photo/2", "https://fixupx.com/u/status/1/photo/2/en"],
    ["https://twitter.com/i/web/status/1", "https://fixupx.com/i/web/status/1/en"],
    ["https://www.instagram.com/reel/AbC", "https://ins.so/reel/AbC"],
    ["https://www.instagram.com/reels/AbC", "https://ins.so/reels/AbC"],
    ["https://www.instagram.com/p/AbC/?img_index=3", "https://ins.so/p/AbC/3"],
    ["https://www.instagram.com/p/AbC/?img_index=1", "https://ins.so/p/AbC"],
    ["https://www.instagram.com/reel/AbC/?img_index=2", "https://ins.so/reel/AbC"],
    ["https://instagram.com/p/Ddv4Np9GjBX/?stkn=d3J5Nmc0eWx2Z2pu", "https://ins.so/p/Ddv4Np9GjBX"],
    ["https://www.tiktok.com/@u/video/123", "https://d.tnktok.com/@u/video/123"],
    ["https://vm.tiktok.com/AbC123", "https://d.tnktok.com/AbC123"],
    ["https://vt.tiktok.com/ZSXow1G3u", "https://d.tnktok.com/ZSXow1G3u"],
    ["https://www.reddit.com/r/x/comments/abc/t", "https://vxreddit.com/r/x/comments/abc/t"],
    ["https://www.reddit.com/r/x/s/Ab12", "https://vxreddit.com/r/x/s/Ab12"],
    ["https://redd.it/abc1", "https://vxreddit.com/abc1"],
    [
      "https://bsky.app/profile/h.bsky.social/post/ID1",
      "https://fxbsky.app/profile/h.bsky.social/post/ID1/en",
    ],
    [
      "https://bsky.app/profile/h.bsky.social/post/ID1/",
      "https://fxbsky.app/profile/h.bsky.social/post/ID1/en",
    ],
    [
      "https://bsky.app/profile/h.bsky.social/post/ID1/photo/2",
      "https://fxbsky.app/profile/h.bsky.social/post/ID1/photo/2/en",
    ],
    ["https://www.threads.net/@u/post/ID1", "https://viewthreads.com/@u/post/ID1"],
    ["https://www.tumblr.com/blog/123/slug", "https://tpmblr.com/blog/123/slug"],
    ["https://blog.tumblr.com/post/123", "https://blog.tpmblr.com/post/123"],
    ["https://www.facebook.com/reel/1755586392105520", "https://facebed.com/reel/1755586392105520"],
    ["https://www.facebook.com/share/1A7GT9DHbm/", "https://facebed.com/share/1A7GT9DHbm"],
    ["https://m.facebook.com/share/p/AbC12/?mibextid=x", "https://facebed.com/share/p/AbC12"],
    [
      "https://www.facebook.com/someone/posts/pfbid0Ab",
      "https://facebed.com/someone/posts/pfbid0Ab",
    ],
    ["https://www.facebook.com/groups/123/posts/456/", "https://facebed.com/groups/123/posts/456"],
    [
      "https://www.facebook.com/marketplace/item/896046112887216/",
      "https://facebed.com/marketplace/item/896046112887216",
    ],
    [
      "https://www.facebook.com/permalink.php?story_fbid=1&id=2",
      "https://facebed.com/permalink.php?story_fbid=1&id=2",
    ],
  ];
  for (const [input, expected] of transforms) {
    const m = matchAny(input);
    const got = m ? buildTransformedUrl(m) : "(no match)";
    check("transforms", `${input} -> ${expected}`, got === expected);
  }

  // Embed styles are read back off the posted link and rebuilt from it
  const fx = findStyledLink("look https://fixupx.com/u/status/1/photo/2/en wow");
  check(
    "styles",
    "reads an X link's style, translation and path",
    fx?.family === "x" && fx.style === "" && fx.toggle && fx.path === "u/status/1/photo/2",
  );
  check(
    "styles",
    "media only keeps translation last",
    fx !== null && buildStyledUrl(fx, "g", true) === "https://g.fixupx.com/u/status/1/photo/2/en",
  );
  check(
    "styles",
    "translation can be switched off",
    fx !== null && buildStyledUrl(fx, "", false) === "https://fixupx.com/u/status/1/photo/2",
  );

  const bsky = findStyledLink("https://m.fxbsky.app/profile/h.bsky.social/post/ID1");
  check(
    "styles",
    "reads a Bluesky link's flag",
    bsky?.family === "bluesky" && bsky.style === "m" && !bsky.toggle,
  );
  const tt = findStyledLink("https://hq.a.tnktok.com/@u/video/123");
  check(
    "styles",
    "reads TikTok's high quality and caption flags",
    tt?.family === "tiktok" && tt.style === "a" && tt.toggle,
  );
  check(
    "styles",
    "TikTok flags rebuild in fxTikTok's order",
    tt !== null &&
      buildStyledUrl(tt, "d", true) === "https://hq.d.tnktok.com/@u/video/123" &&
      buildStyledUrl(tt, "", false) === "https://tnktok.com/@u/video/123",
  );
  check(
    "styles",
    "short TikTok links keep their id",
    buildStyledUrl(findStyledLink("https://d.tnktok.com/ZSXow1G3u")!, "a", false) ===
      "https://a.tnktok.com/ZSXow1G3u",
  );
  check(
    "styles",
    "links with no styles, or flags the menu doesn't offer, are skipped",
    findStyledLink("https://ins.so/reel/AbC https://vxreddit.com/r/x/comments/a") === null &&
      findStyledLink("https://zz.fixupx.com/u/status/1") === null,
  );

  // Links already on a fixer frontend: matched as pre-embedded by path shape
  // (any domain, even mirrors we have never heard of) or by the short-form
  // domain list, and kept unchanged so they get moved without rewriting.
  const preEmbedded = [
    "https://toinstagram.com/reel/AbC",
    "https://fixupx.com/u/status/1",
    "https://fxtwitter.com/u/status/1",
    "https://cunnyx.com/u/status/1",
    "https://some-unknown-mirror.net/u/status/1",
    "https://ddinstagram.com/p/AbC",
    "https://vxreddit.com/r/x/comments/abc",
    "https://viewthreads.com/@u/post/ID1",
    "https://d.tnktok.com/@u/video/123",
    "https://d.tnktok.com/AbC123",
    "https://facebed.com/reel/1755586392105520",
  ];
  for (const input of preEmbedded) {
    const m = matchAny(input);
    const ok = m?.which === "pre-embedded" && buildTransformedUrl(m) === input;
    check("transforms", `${input} -> pre-embedded, unchanged`, ok);
  }

  // Links that must NOT match (unfixable direct media, bare fixer homepages,
  // clean links with only functional params).
  const noMatch = [
    "https://v.redd.it/xyz",
    "https://i.redd.it/xyz.jpg",
    "https://fixupx.com/",
    "https://youtube.com/watch?v=abc&t=42",
    "https://www.facebook.com/someone",
  ];
  for (const input of noMatch) {
    check("transforms", `${input} -> no match`, matchAny(input) === null);
  }

  // Tracking-junk cleaning: non-media links with tracker params get offered
  // an in-place clean; functional params survive.
  check(
    "tracking",
    "strips utm_*/fbclid, keeps functional params",
    stripTracking("https://example.com/p?utm_source=x&utm_medium=y&fbclid=z&id=7") ===
      "https://example.com/p?id=7",
  );
  check(
    "tracking",
    "returns null when nothing to strip",
    stripTracking("https://example.com/p?id=7") === null,
  );
  // Short, widely-reused keys are left alone: a site can legitimately mean
  // something functional by them, and a wrong strip breaks the link.
  check(
    "tracking",
    "generic keys are not treated as trackers",
    stripTracking("https://example.com/p?si=1&ref_url=2&share_id=3&spm=4") === null,
  );
  // Kept params must come out byte-for-byte: re-encoding them (a "," to %2C,
  // %20 to +) can change what the site receives.
  check(
    "tracking",
    "kept params and fragment are not re-encoded",
    stripTracking("https://example.com/p?q=a,b%20c&utm_source=x&tags=x+y#sec-2") ===
      "https://example.com/p?q=a,b%20c&tags=x+y#sec-2",
  );
  check(
    "tracking",
    "si is share tracking on YouTube and Spotify only",
    stripTracking("https://youtu.be/abc?si=XYZ&t=42") === "https://youtu.be/abc?t=42" &&
      stripTracking("https://open.spotify.com/track/1?si=abc") ===
        "https://open.spotify.com/track/1" &&
      stripTracking("https://www.youtube.com/watch?v=abc&t=42") === null,
  );
  check(
    "tracking",
    "Amazon ref junk goes, the variant pick stays",
    stripTracking("https://www.amazon.com/dp/B0ABC/ref=sr_1_1?crid=X&qid=1&sr=8-1&psc=1&th=1") ===
      "https://www.amazon.com/dp/B0ABC?psc=1&th=1",
  );
  check(
    "tracking",
    "_gl, gad_source, srsltid and HubSpot keys are stripped",
    stripTracking(
      "https://shop.example/p?id=1&_gl=1*abc&gad_source=1&srsltid=x&__hstc=1&hsa_acc=2",
    ) === "https://shop.example/p?id=1",
  );
  check(
    "tracking",
    "URLs come out of <>, ||spoilers||, markdown and parentheses whole",
    findUrls(
      "<https://a.example/?x=1> ||https://b.example/p|| (see https://c.example/q) " +
        "[t](https://d.example/r) https://en.wikipedia.org/wiki/Foo_(bar).",
    ).join(" ") ===
      "https://a.example/?x=1 https://b.example/p https://c.example/q " +
        "https://d.example/r https://en.wikipedia.org/wiki/Foo_(bar)",
  );
  check(
    "tracking",
    "a tracking clean cleans every tracked link in the message",
    (() => {
      const text = "a https://a.example/?utm_source=1 b <https://b.example/?fbclid=2&k=v>";
      const m = matchAny(text);
      return (
        m?.which === "tracking" &&
        rewriteContent(text, m).rewrittenText === "a https://a.example/ b <https://b.example/?k=v>"
      );
    })(),
  );
  // The Copy button replies with newLink alone, so it must be the bare link
  // even when the poster's text has punctuation or <> right against it.
  const copyCases: Array<[string, string, string]> = [
    [
      "<https://fixupx.com/u/status/1>",
      "https://fixupx.com/u/status/1",
      "<https://fixupx.com/u/status/1>",
    ],
    [
      "see https://blog.tumblr.com/post/123/slug.",
      "https://blog.tpmblr.com/post/123/slug",
      "see https://blog.tpmblr.com/post/123/slug.",
    ],
    [
      "(https://www.reddit.com/r/a/comments/b/c/?utm_source=x)",
      "https://vxreddit.com/r/a/comments/b/c",
      "(https://vxreddit.com/r/a/comments/b/c)",
    ],
    [
      "https://x.com/u/status/1?s=20!",
      "https://fixupx.com/u/status/1/en",
      "https://fixupx.com/u/status/1/en!",
    ],
  ];
  for (const [input, link, text] of copyCases) {
    const m = matchAny(input);
    const r = m ? rewriteContent(input, m) : null;
    check(
      "tracking",
      `copy link is bare for ${input}`,
      r?.newLink === link && r.rewrittenText === text,
    );
  }
  // Findings from review: each of these used to come out wrong
  const dc = "https://en.wikipedia.org/wiki/Washington,_D.C.?utm_source=x";
  const dcMatch = matchAny(dc);
  check(
    "tracking",
    "path punctuation before a tracking query survives",
    dcMatch !== null &&
      rewriteContent(dc, dcMatch).newLink === "https://en.wikipedia.org/wiki/Washington,_D.C.",
  );
  const shop = "https://shop.example.com/p/widget?s=large&t=red&id=3";
  const shopMatch = matchAny(shop);
  check(
    "tracking",
    "a post-shaped path on an unknown host keeps its s/t params",
    shopMatch !== null && buildTransformedUrl(shopMatch) === shop,
  );
  const nested =
    "https://r.example.com/go?u=https://a.com/?fbclid=1&sig=abc and https://a.com/?fbclid=1";
  const nestedMatch = matchAny(nested);
  check(
    "tracking",
    "a link nested in another link's query is left alone",
    nestedMatch !== null &&
      rewriteContent(nested, nestedMatch).rewrittenText ===
        "https://r.example.com/go?u=https://a.com/?fbclid=1&sig=abc and https://a.com/",
  );
  // Every platform's link comes out in one shape: no share params, no
  // fragment, no trailing slash. Functional params are kept.
  const shapeCases: Array<[string, string]> = [
    [
      "https://old.reddit.com/r/a/comments/b/c/?share_id=x#thing",
      "https://vxreddit.com/r/a/comments/b/c",
    ],
    ["https://www.tumblr.com/blog/123/slug?source=share#notes", "https://tpmblr.com/blog/123/slug"],
    ["https://blog.tumblr.com/post/123/", "https://blog.tpmblr.com/post/123"],
    ["https://fixupx.com/u/status/1/?s=20&t=abc", "https://fixupx.com/u/status/1"],
    ["https://tnktok.com/@a/video/123?is_from_webapp=1", "https://tnktok.com/@a/video/123"],
    [
      "https://www.facebook.com/permalink.php?story_fbid=1&id=2&mibextid=x",
      "https://facebed.com/permalink.php?story_fbid=1&id=2",
    ],
  ];
  for (const [input, link] of shapeCases) {
    const m = matchAny(input);
    check("transforms", `${input} normalises`, m !== null && buildTransformedUrl(m) === link);
  }
  check(
    "tracking",
    "a media move also cleans the other links it carries",
    (() => {
      const text = "https://x.com/u/status/1 and https://shop.example/p?utm_source=x";
      const m = matchAny(text);
      return (
        m !== null &&
        rewriteContent(text, m).rewrittenText ===
          "https://fixupx.com/u/status/1/en and https://shop.example/p"
      );
    })(),
  );
  const tracked = matchAny("look https://example.com/article?utm_source=news&fbclid=abc123&id=7");
  check(
    "tracking",
    "tracked link matches as 'tracking' with the cleaned URL",
    tracked?.which === "tracking" &&
      buildTransformedUrl(tracked) === "https://example.com/article?id=7",
  );
  const socialTail = matchAny("https://x.com/u/status/1?s=20&t=trackme");
  check(
    "tracking",
    "platform rewrite drops the ?s=20&t=... tail",
    socialTail !== null &&
      rewriteContent("https://x.com/u/status/1?s=20&t=trackme", socialTail).rewrittenText ===
        "https://fixupx.com/u/status/1/en",
  );

  // "$&" and friends are substitution patterns to String.replace, and a URL
  // path may hold them, so the rewritten link has to go in through a function
  // rather than as a replacement string.
  const dollarTracked = "https://example.com/a$&b?utm_source=x";
  const dollarMatch = matchAny(dollarTracked);
  check(
    "tracking",
    "a $ in a cleaned link is inserted literally",
    dollarMatch !== null &&
      rewriteContent(dollarTracked, dollarMatch).rewrittenText === "https://example.com/a$&b",
  );
  const dollarPost = "https://www.tumblr.com/blog/123/my$&slug";
  const dollarPlatform = matchAny(dollarPost);
  check(
    "tracking",
    "a $ in a platform link survives the rewrite",
    dollarPlatform !== null &&
      rewriteContent(dollarPost, dollarPlatform).rewrittenText ===
        "https://tpmblr.com/blog/123/my$&slug",
  );
}

/**
 * Stub network for the embed check: each URL maps to a canned response, and
 * every requested URL is recorded so a check can assert what was never tried.
 * @param routes - Response factory per exact URL; anything else rejects.
 * @returns The fetch stand-in and the list of URLs it was asked for.
 */
function stubFetch(routes: Record<string, () => Response>): {
  fetchImpl: FetchLike;
  requested: string[];
} {
  const requested: string[] = [];
  const fetchImpl: FetchLike = (url) => {
    requested.push(url);
    const route = routes[url];
    return route ? Promise.resolve(route()) : Promise.reject(new Error(`unreachable ${url}`));
  };
  return { fetchImpl, requested };
}

/**
 * A stubbed media response carrying only a content type.
 * @param type - The Content-Type header to serve.
 * @returns The response.
 */
function mediaResponse(type: string): Response {
  return new Response("x", { headers: { "content-type": type } });
}

/**
 * Verifies the Facebed check: its login-wall stub (a 200 with no og:site_name)
 * is refused, while a real embed passes even when it declares no media.
 * @returns A promise that resolves once every case has run.
 */
async function checkFacebed(): Promise<void> {
  const url = "https://facebed.com/share/AbC";
  const stub = (html: string): FetchLike =>
    stubFetch({ [url]: () => new Response(html) }).fetchImpl;
  // The stub Facebed served for a marketplace share link it could not read
  const loginWall =
    '<meta property="og:title" content="Log in or sign up to view"/>' +
    '<meta http-equiv="refresh" content="0;url=https://www.facebook.com/share/AbC"/>';
  check(
    "facebook",
    "facebed's login-wall stub is refused",
    (await facebedProblem(url, stub(loginWall))) === "login wall",
  );
  // Real embeds meta-refresh humans to Facebook too, so that is no failure sign
  const textPost =
    '<meta property="og:title" content="Someone"/>' +
    '<meta property="og:site_name" content="facebed by pi.kt"/>' +
    '<meta http-equiv="refresh" content="0;url=https://www.facebook.com/share/AbC"/>';
  check(
    "facebook",
    "a text-only facebed embed passes without media",
    (await facebedProblem(url, stub(textPost))) === null,
  );
  check(
    "facebook",
    "an unreachable facebed is refused",
    (await facebedProblem(url, stubFetch({}).fetchImpl)) !== null,
  );

  // The bot's own fallback preview, read from Facebook's tags
  check(
    "facebook",
    "facebook's login wall gives no fallback preview",
    parseFacebookPreview(loginWall) === null,
  );
  const listing = parseFacebookPreview(
    '<meta property="og:title" content="Miku &amp; friends bag" />' +
      '<meta property="og:url" content="https://www.facebook.com/marketplace/item/1/" />' +
      '<meta property="og:description" content="Pick up only" />' +
      '<meta property="og:image" content="https://scontent.example/a.jpg?x=1&amp;y=2" />',
  );
  check(
    "facebook",
    "a listing's tags give a decoded fallback preview",
    listing?.title === "Miku & friends bag" &&
      listing.url === "https://www.facebook.com/marketplace/item/1/" &&
      listing.description === "Pick up only" &&
      listing.image === "https://scontent.example/a.jpg?x=1&y=2",
  );
  const fbUrl = "https://www.facebook.com/share/AbC";
  const fallback = await fetchFacebookPreview(
    "share/AbC",
    stubFetch({ [fbUrl]: () => new Response(loginWall) }).fetchImpl,
  );
  check("facebook", "a login-walled facebook fetch gives no preview", fallback === null);
  const embed = listing ? buildFacebookEmbed(listing).toJSON() : null;
  check(
    "facebook",
    "the fallback embed links the listing and shows its photo",
    embed?.url === listing?.url && embed?.image?.url === listing?.image,
  );
}

/**
 * Verifies the Instagram mirror check: meta tags are read in either attribute
 * order, a reel whose "video" is really its cover image falls through to the
 * next mirror, posts never go to a video-only mirror, and a link no mirror can
 * embed picks nothing.
 * @returns A promise that resolves once every case has run.
 */
async function checkInstagramFrontends(): Promise<void> {
  // Share links name no post: the redirect Instagram answers with does
  const shareCases: Array<[string, string]> = [
    ["https://www.instagram.com/share/GFc1rVz9p", "GFc1rVz9p"],
    ["https://instagram.com/share/reel/AbC_1/", "reel/AbC_1"],
    ["https://www.instagram.com/share/p/AbC", "p/AbC"],
  ];
  for (const [input, code] of shareCases) {
    const m = matchAny(input);
    check(
      "instagram",
      `${input} is a share link`,
      m?.which === "instagram-share" && m.captures[0] === code,
    );
  }
  const shareText = "look https://www.instagram.com/share/GFc1rVz9p lol";
  const share = matchAny(shareText)!;
  const resolved = await resolveInstagramShare(
    share,
    stubFetch({
      "https://www.instagram.com/share/GFc1rVz9p/": () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://www.instagram.com/reel/DhM7zZxBnfN/?gwpx=x" },
        }),
    }).fetchImpl,
  );
  check(
    "instagram",
    "a share link resolves to its reel and rewrites in place",
    resolved &&
      share.which === "instagram" &&
      rewriteContent(shareText, share).rewrittenText === "look https://ins.so/reel/DhM7zZxBnfN lol",
  );
  const dead = matchAny("https://www.instagram.com/share/Gone1")!;
  const deadResolved = await resolveInstagramShare(
    dead,
    stubFetch({
      "https://www.instagram.com/share/Gone1/": () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://www.instagram.com/accounts/login/" },
        }),
    }).fetchImpl,
  );
  check(
    "instagram",
    "a share link that leads to no post stays unresolved",
    !deadResolved && dead.which === "instagram-share",
  );

  // The page toinstagram served for a reel it could only half-scrape
  const instaFixPage =
    '<meta name="twitter:player:stream" content="/videos/AbC/1"/>' +
    '<meta property="og:video" content="/videos/AbC/1"/>' +
    '<meta property="og:video:type" content="video/mp4"/>';
  const declared = declaredMedia(instaFixPage, "https://toinstagram.com/reel/AbC");
  check(
    "instagram",
    "reads a relative og:video as video",
    declared?.kind === "video" && declared.url === "https://toinstagram.com/videos/AbC/1",
  );
  const imageOnly = declaredMedia(
    '<meta content="https://cdn.example/a.jpg?x=1&amp;y=2" property="og:image">',
    "https://toinstagram.com/p/AbC",
  );
  check(
    "instagram",
    "reads content-first og:image and decodes &amp;",
    imageOnly?.kind === "image" && imageOnly.url === "https://cdn.example/a.jpg?x=1&y=2",
  );
  check(
    "instagram",
    "a page declaring no media reads as null",
    declaredMedia('<meta name="theme-color" content="#fff">', "https://a.example/") === null,
  );

  // No ins.so route in these stubs, so it reads as unreachable and is skipped
  const vxPage = '<meta property="og:video" content="https://cdn.vx.example/v.mp4">';
  const halfScrape = stubFetch({
    "https://toinstagram.com/reel/AbC": () => new Response(instaFixPage),
    "https://toinstagram.com/videos/AbC/1": () => mediaResponse("image/jpeg"),
    "https://vxinstagram.com/reel/AbC": () => new Response(vxPage),
    "https://cdn.vx.example/v.mp4": () => mediaResponse("video/mp4"),
  });
  check(
    "instagram",
    "reel served as its cover image falls through to the next mirror",
    (await pickInstagramFrontend("reel/AbC", halfScrape.fetchImpl))?.host === "vxinstagram.com",
  );

  // ins.so is tried first; when it plays, the other mirrors are never asked
  const rehostFirst = stubFetch({
    "https://toinstagram.com/reel/AbC": () => new Response(instaFixPage),
    "https://toinstagram.com/videos/AbC/1": () => mediaResponse("image/jpeg"),
    "https://ins.so/reel/AbC": () =>
      new Response('<meta property="og:video" content="https://ins.so/offload/AbC/0.mp4">'),
    "https://ins.so/offload/AbC/0.mp4": () => mediaResponse("application/octet-stream"),
  });
  check(
    "instagram",
    "a reel ins.so can play is picked there, before toinstagram",
    (await pickInstagramFrontend("reel/AbC", rehostFirst.fetchImpl))?.host === "ins.so" &&
      rehostFirst.requested.every((u) => u.includes("ins.so")),
  );
  check(
    "instagram",
    "ins.so's embed reads as showing no caption",
    (await pickInstagramFrontend("reel/AbC", rehostFirst.fetchImpl))?.showsCaption === false,
  );
  const captioned = stubFetch({
    "https://ins.so/reel/AbC": () =>
      new Response(
        '<meta property="og:description" content="Chocolate milk"/>' +
          '<meta property="og:video" content="https://ins.so/offload/AbC/0.mp4">',
      ),
    "https://ins.so/offload/AbC/0.mp4": () => mediaResponse("video/mp4"),
  });
  check(
    "instagram",
    "a mirror page with og:description reads as showing its caption",
    (await pickInstagramFrontend("reel/AbC", captioned.fetchImpl))?.showsCaption === true,
  );

  const allDown = stubFetch({
    "https://toinstagram.com/reel/AbC": () => new Response(instaFixPage),
    "https://toinstagram.com/videos/AbC/1": () => mediaResponse("image/jpeg"),
    "https://vxinstagram.com/reel/AbC": () => new Response("Bad Gateway", { status: 502 }),
  });
  check(
    "instagram",
    "no mirror able to embed the reel picks nothing",
    (await pickInstagramFrontend("reel/AbC", allDown.fetchImpl)) === null,
  );

  const post = stubFetch({
    "https://toinstagram.com/p/AbC": () =>
      new Response('<meta property="og:image" content="/images/AbC/1">'),
    "https://toinstagram.com/images/AbC/1": () => mediaResponse("image/jpeg"),
  });
  check(
    "instagram",
    "photo post embeds on toinstagram, vxinstagram never tried",
    (await pickInstagramFrontend("p/AbC", post.fetchImpl))?.host === "toinstagram.com" &&
      !post.requested.some((u) => u.includes("vxinstagram")),
  );

  // ins.so serves its re-hosted videos as octet-stream: generic, so not a mismatch
  const rehosted = stubFetch({
    "https://ins.so/reel/AbC": () =>
      new Response('<meta property="og:video" content="https://ins.so/offload/AbC/0.mp4">'),
    "https://ins.so/offload/AbC/0.mp4": () => mediaResponse("application/octet-stream"),
  });
  check(
    "instagram",
    "a video served as octet-stream passes",
    (await mirrorProblem("https://ins.so/reel/AbC", rehosted.fetchImpl)) === null,
  );

  const bounced = new Response("");
  Object.defineProperty(bounced, "url", { value: "https://www.instagram.com/reel/AbC" });
  const bounce = stubFetch({ "https://toinstagram.com/reel/AbC": () => bounced });
  check(
    "instagram",
    "a mirror that bounces to Instagram is a problem",
    (await mirrorProblem("https://toinstagram.com/reel/AbC", bounce.fetchImpl)) ===
      "redirected to instagram.com",
  );
  check(
    "instagram",
    "an unreachable mirror is a problem, not a throw",
    (await mirrorProblem("https://gone.example/reel/AbC", stubFetch({}).fetchImpl)) !== null,
  );

  // The slide survives while the share junk on either side of it is dropped
  const slideLink = "look https://www.instagram.com/p/AbC/?igsh=xyz&img_index=2&utm_source=ig !";
  const slideMatch = matchAny(slideLink);
  check(
    "instagram",
    "img_index mid-query becomes a slide path, with no query left over",
    slideMatch !== null &&
      rewriteContent(slideLink, slideMatch).rewrittenText === "look https://ins.so/p/AbC/2 !",
  );
  check(
    "instagram",
    "a slide link is checked on its slide path",
    slideMatch !== null && instagramPath(slideMatch.captures) === "p/AbC/2",
  );

  const reel = matchAny("https://www.instagram.com/reel/AbC");
  const photo = matchAny("https://www.instagram.com/p/AbC");
  check(
    "instagram",
    "rewrite uses the picked mirror, else the first for the link's kind",
    reel !== null &&
      photo !== null &&
      buildTransformedUrl({ ...reel, frontend: "vxinstagram.com" }) ===
        "https://vxinstagram.com/reel/AbC" &&
      buildTransformedUrl(photo) === "https://ins.so/p/AbC",
  );
}

/** Instagram's preview tags for the reel Dd1jXyExj1-, as served to Discord's crawler. */
const IG_REEL_PAGE =
  '<meta property="og:title" content="Juliette Moreno on Instagram: &quot;Chocolate milk JACKET &#x1f36b;&#x1f633;\n\n#trending #viral&quot;" />' +
  '<meta property="og:description" content="1M likes, 2,531 comments - itsmejuliette on September 28, 2026: &quot;Chocolate milk JACKET &#x1f36b;&#x1f633;\n\n#trending #viral&quot;. " />';

/** Preview tags for a post whose account has no display name, with dot spacer lines. */
const IG_HANDLE_ONLY_PAGE =
  '<meta property="og:title" content="&#064;kishore_mondal_official on Instagram: &quot;x&quot;" />' +
  '<meta property="og:description" content="50M likes, 505K comments - kishore_mondal_official on April 11, 2025: &quot;Milne Lage Dil &#x1f90d; \n.\n.\n.\n#trendingreels #singing&quot;. " />';

/**
 * Verifies the Instagram caption the bot adds when the mirror's embed has
 * none: parsing Instagram's preview tags, tidying and escaping the text, and
 * placing it in the repost header where edits and the length cap respect it.
 * @returns A promise that resolves once every case has run.
 */
async function checkInstagramCaptions(): Promise<void> {
  check(
    "ig caption",
    "decodes numeric and named entities",
    decodeEntities("&#064;a &#x1f36b; &quot;x&quot; &amp; &bogus;") === '@a 🍫 "x" & &bogus;',
  );

  const reel = parseInstagramMeta(IG_REEL_PAGE);
  check(
    "ig caption",
    "reads name, handle, counts and caption from the preview tags",
    reel?.name === "Juliette Moreno" &&
      reel.handle === "itsmejuliette" &&
      reel.likes === "1M" &&
      reel.comments === "2,531" &&
      reel.text === "Chocolate milk JACKET 🍫😳\n\n#trending #viral",
  );
  check(
    "ig caption",
    "formats a quote block with no blank line in it",
    reel !== null &&
      formatCaption(reel) ===
        "> **Juliette Moreno** (@itsmejuliette) · ❤️ 1M · 💬 2,531\n" +
          "> Chocolate milk JACKET 🍫😳\n>\n> #trending #viral",
  );

  const handleOnly = parseInstagramMeta(IG_HANDLE_ONLY_PAGE);
  check(
    "ig caption",
    "no display name shows the escaped handle alone, dot spacers dropped",
    handleOnly !== null &&
      handleOnly.name === undefined &&
      formatCaption(handleOnly) ===
        "> **@kishore\\_mondal\\_official** · ❤️ 50M · 💬 505K\n" +
          "> Milne Lage Dil 🤍\n> #trendingreels #singing",
  );
  check(
    "ig caption",
    "unrecognised tags parse as null",
    parseInstagramMeta('<meta property="og:description" content="Log in to Instagram">') === null,
  );
  check(
    "ig caption",
    "hidden counts and an empty caption still parse",
    parseInstagramMeta('<meta property="og:description" content="someone on May 1, 2026. " />')
      ?.handle === "someone",
  );

  const long = tidyCaption("a".repeat(400));
  check(
    "ig caption",
    "long captions are cut to the limit with an ellipsis",
    [...long].length === CAPTION_MAX_CHARS && long.endsWith("…"),
  );
  check(
    "ig caption",
    "markdown is escaped and links are wrapped so they add no embed",
    formatCaption({ handle: "h", text: "wow *so* cool https://x.com/a_b" }) ===
      "> **@h**\n> wow \\*so\\* cool <https://x.com/a_b>",
  );

  const header = formatCaption({ handle: "h", text: "line one\n\nline two" });
  const moved = buildMovedContent("<@1>", "https://ins.so/p/AbC", header);
  check(
    "ig caption",
    "caption sits in the fixed header, above the edit split",
    moved.split("\n\n")[0] === `from <@1>\n${header}` &&
      moved.split("\n\n").slice(1).join("\n\n") === "https://ins.so/p/AbC",
  );
  check(
    "ig caption",
    "caption is dropped when it would push past 2000 characters",
    buildMovedContent("<@1>", "x".repeat(1980), header) === `from <@1>\n\n${"x".repeat(1980)}`,
  );

  const fromInstagram = stubFetch({
    "https://www.instagram.com/reel/AbC/": () => new Response(IG_REEL_PAGE),
  });
  check(
    "ig caption",
    "fetches from Instagram's crawler page",
    (await fetchInstagramCaption("reel/AbC", fromInstagram.fetchImpl))?.handle === "itsmejuliette",
  );
  check(
    "ig caption",
    "an unreachable Instagram gives no caption rather than throwing",
    (await fetchInstagramCaption("reel/AbC", stubFetch({}).fetchImpl)) === null,
  );
}

/** Verifies which messages "Fix" treats as having something to fix. */
function checkFixLinks(): void {
  check("fix-links", "an X link is fixable", hasFixableLinks("look https://x.com/u/status/1"));
  check(
    "fix-links",
    "a tracked link is fixable",
    hasFixableLinks("https://a.example/?utm_source=1"),
  );
  check("fix-links", "a plain link is not fixable", !hasFixableLinks("https://a.example/page"));
  check(
    "fix-links",
    "a link already on a fixer is not fixable",
    !hasFixableLinks("https://fixupx.com/u/status/1/en"),
  );
  check("fix-links", "text with no links is not fixable", !hasFixableLinks("hello there"));
  check(
    "fix-links",
    "/fix swaps each link in place and keeps the text around it",
    applyFixedLinks("see <https://x.com/u/status/1>. and https://a.example/p", {
      links: [],
      replacements: new Map([["https://x.com/u/status/1", "https://fixupx.com/u/status/1/en"]]),
      embeds: [],
      unembeddable: 0,
    }) === "see <https://fixupx.com/u/status/1/en>. and https://a.example/p",
  );
}

/**
 * Verifies the repost content builders: the moved message carries the
 * transformed link (so it embeds), and the source pointer links to the moved
 * message for quick access, naming anyone the original tagged.
 */
function checkRepostContent(): void {
  const rewritten = "look https://vxinstagram.com/reel/x";
  const moved = buildMovedContent("<@1>", rewritten);
  check(
    "repost",
    "moved message carries the rewritten text verbatim",
    moved === `from <@1>\n\n${rewritten}`,
  );
  const movedUrl = "https://discord.com/channels/1/2/3";
  const pointer = buildPointerContent("<@1>", [], movedUrl);
  check(
    "repost",
    "source pointer links to the moved message",
    pointer === `<@1> SENT SLOP ${movedUrl}`,
  );
  check(
    "repost",
    "source pointer names anyone the original tagged",
    buildPointerContent("<@1>", ["<@2>"], movedUrl) === `<@1> SENT SLOP TO <@2> ${movedUrl}`,
  );
  check(
    "repost",
    "several tagged users all make the pointer",
    buildPointerContent("<@1>", ["<@2>", "<@3>"], movedUrl) ===
      `<@1> SENT SLOP TO <@2> <@3> ${movedUrl}`,
  );

  check(
    "repost",
    "mentions are collected in order, deduped, without the poster",
    collectMentions("hey <@3> and <@!2> and <@3> and me <@1>", "1").join(" ") === "<@3> <@2>",
  );
  check(
    "repost",
    "role and channel tokens are not treated as mentions",
    collectMentions("<@&99> over in <#88> look <@2>", "1").join(" ") === "<@2>",
  );
}

/**
 * Builds the fakes {@link repostWithOptionalStub} touches, with a scripted send.
 * @param send - Stands in for the target channel's send, resolving with a moved
 * message or rejecting the way Discord would.
 * @param attachmentUrl - CDN URL of one attachment on the original, omitted
 * for a message that carries none.
 * @returns The fake original and channels, plus readers for whether the
 * original ended up deleted and how many sends the target took.
 */
function fakeMove(
  send: () => Promise<unknown>,
  attachmentUrl?: string,
): {
  original: Message<true>;
  source: GuildTextBasedChannel;
  target: GuildTextBasedChannel;
  deleted: () => boolean;
  sends: () => number;
} {
  let deleted = false;
  let sends = 0;
  const original = {
    id: "orig1",
    author: { id: "1" },
    content: "look https://x.com/a/status/1",
    attachments: attachmentUrl ? new Map([["a1", { url: attachmentUrl }]]) : new Map(),
    delete: async () => {
      deleted = true;
      return original;
    },
  };
  const source = { id: "c1", send: async () => ({ id: "stub1" }) };
  const target = {
    id: "c2",
    send: async () => {
      sends += 1;
      return send();
    },
  };
  return {
    original: original as unknown as Message<true>,
    source: source as unknown as GuildTextBasedChannel,
    target: target as unknown as GuildTextBasedChannel,
    deleted: () => deleted,
    sends: () => sends,
  };
}

/**
 * Builds the rejection discord.js raises for an API refusal, which carries the
 * numeric code the retry decision reads.
 * @param code - Discord API error code, e.g. 50001 for Missing Access.
 * @param message - The message Discord returned.
 * @returns A rejection shaped like a DiscordAPIError.
 */
function apiError(code: number, message: string): Error & { code: number } {
  return Object.assign(new Error(message), { code });
}

/**
 * Verifies the move's ordering. The poster's message is deleted for them, so a
 * send that fails - the "from <@id>" prefix pushing a near-limit message past
 * 2000 characters, a missing permission in the target - must leave it where it
 * is rather than destroy it with nothing put back.
 */
async function checkRepostOrdering(): Promise<void> {
  const failing = fakeMove(() => Promise.reject(new Error("Invalid Form Body: content too long")));
  const refused = await repostWithOptionalStub(
    failing.original,
    "look https://fixupx.com/a/status/1",
    failing.source,
    failing.target,
    true,
  );
  check("repost", "a failed post moves nothing", refused.moved === undefined);
  check("repost", "a failed post leaves the original in place", !failing.deleted());

  const working = fakeMove(() =>
    Promise.resolve({ id: "moved1", url: "https://discord.com/channels/1/2/3" }),
  );
  const done = await repostWithOptionalStub(
    working.original,
    "look https://fixupx.com/a/status/1",
    working.source,
    working.target,
    true,
  );
  check("repost", "a successful post returns the moved message", done.moved?.id === "moved1");
  check("repost", "a successful post deletes the original", working.deleted());
  check("repost", "a successful cross-channel post leaves a pointer", done.stub?.id === "stub1");
}

/**
 * Verifies a move whose original cannot be deleted. Deleted by the poster
 * meanwhile: the copy comes back down and no pointer goes up. Refused for
 * permissions: the copy stands, but with the original still there a pointer
 * would only be a third copy.
 */
async function checkRepostDeleteFailure(): Promise<void> {
  let copyRemoved = false;
  const movedCopy = (): Promise<unknown> =>
    Promise.resolve({
      id: "moved1",
      url: "https://discord.com/channels/1/2/3",
      delete: async () => {
        copyRemoved = true;
      },
    });
  const failingDelete = (code: number, message: string): ReturnType<typeof fakeMove> => {
    const move = fakeMove(movedCopy);
    (move.original as unknown as { delete: () => Promise<never> }).delete = () =>
      Promise.reject(apiError(code, message));
    return move;
  };

  const gone = failingDelete(10008, "Unknown Message");
  const goneOutcome = await repostWithOptionalStub(
    gone.original,
    "look https://fixupx.com/a/status/1",
    gone.source,
    gone.target,
    true,
  );
  check(
    "repost",
    "an original deleted mid-move takes the copy down too",
    goneOutcome.failure === "gone" && copyRemoved && !goneOutcome.stub,
  );

  copyRemoved = false;
  const locked = failingDelete(50013, "Missing Permissions");
  const lockedOutcome = await repostWithOptionalStub(
    locked.original,
    "look https://fixupx.com/a/status/1",
    locked.source,
    locked.target,
    true,
  );
  check(
    "repost",
    "an original the bot cannot delete keeps the copy but gets no pointer",
    lockedOutcome.moved?.id === "moved1" && !lockedOutcome.stub && !copyRemoved,
  );
}

/**
 * Verifies the held prompt leaves alongside the original, only once the copy
 * is up, and stays when the copy could not be posted.
 */
async function checkRepostRemovesTogether(): Promise<void> {
  const order: string[] = [];
  const working = fakeMove(() => {
    order.push("copy");
    return Promise.resolve({ id: "moved1", url: "https://discord.com/channels/1/2/3" });
  });
  (working.original as unknown as { delete: () => Promise<void> }).delete = async () =>
    void order.push("original");
  await repostWithOptionalStub(
    working.original,
    "look https://fixupx.com/a/status/1",
    working.source,
    working.target,
    true,
    undefined,
    async () => void order.push("prompt"),
  );
  check(
    "repost",
    "the prompt goes with the original, after the copy",
    order[0] === "copy" && order.includes("original") && order.includes("prompt"),
  );

  let promptRemoved = false;
  const broken = fakeMove(() => Promise.reject(new Error("content too long")));
  await repostWithOptionalStub(
    broken.original,
    "look https://fixupx.com/a/status/1",
    broken.source,
    broken.target,
    true,
    undefined,
    async () => {
      promptRemoved = true;
    },
  );
  check("repost", "a failed copy leaves the prompt to the caller", !promptRemoved);
}

/**
 * Verifies what a failed move reports and what it retries. A target that
 * refuses the bot refuses the attachment fallback in exactly the same way, so
 * spending a second request on it only delays telling the poster.
 */
async function checkRepostFailureReporting(): Promise<void> {
  const blocked = fakeMove(
    () => Promise.reject(apiError(50001, "Missing Access")),
    "https://cdn.discordapp.com/a.png",
  );
  const refused = await repostWithOptionalStub(
    blocked.original,
    "look https://fixupx.com/a/status/1",
    blocked.source,
    blocked.target,
    true,
  );
  check("repost", "a refused target is reported as blocked", refused.failure === "blocked");
  check("repost", "a refused target is not retried with links", blocked.sends() === 1);

  const tooBig = fakeMove(
    () => Promise.reject(apiError(40005, "Request entity too large")),
    "https://cdn.discordapp.com/big.mov",
  );
  await repostWithOptionalStub(
    tooBig.original,
    "look https://fixupx.com/a/status/1",
    tooBig.source,
    tooBig.target,
    true,
  );
  check("repost", "an oversized upload falls back to the CDN links", tooBig.sends() === 2);

  const broken = fakeMove(() => Promise.reject(new Error("content too long")));
  const failed = await repostWithOptionalStub(
    broken.original,
    "look https://fixupx.com/a/status/1",
    broken.source,
    broken.target,
    true,
  );
  check("repost", "any other failure is reported as failed", failed.failure === "failed");

  check(
    "repost",
    "codes a retry cannot fix block it",
    blocksRetry(apiError(50001, "Missing Access")) &&
      blocksRetry(apiError(50013, "Missing Permissions")) &&
      !blocksRetry(apiError(40005, "Request entity too large")) &&
      !blocksRetry(new Error("content too long")),
  );

  check(
    "repost",
    "a blocked move names the channel and the reason",
    buildFailureNotice("<#2>", true).includes("<#2>") &&
      buildFailureNotice("<#2>", true).includes("permission") &&
      !buildFailureNotice("<#2>", false).includes("permission"),
  );
  check(
    "repost",
    "a same-channel failure names no channel",
    !buildFailureNotice(null, true).includes("<#"),
  );

  // Every link prompt shares one button shape, so the same answer sits in the
  // same place with the same id whichever prompt it is.
  const shapes = (["Move", "Rewrite", "Clean"] as const).flatMap((action) =>
    [false, true].map((countdown) => promptButtons(action, countdown)),
  );
  check(
    "repost",
    "every prompt's buttons share ids, order and colours",
    shapes.every(
      (row) =>
        row.map((b) => `${b.id}:${b.style}`).join() ===
        shapes[0].map((b) => `${b.id}:${b.style}`).join(),
    ),
  );
  check(
    "repost",
    "prompt buttons name their action, and a countdown skips the wait",
    promptButtons("Move", false)
      .map((b) => b.label)
      .join() === "Move,Copy,No" &&
      promptButtons("Rewrite", true)
        .map((b) => b.label)
        .join() === "Rewrite,Copy,Cancel" &&
      promptButtons("Clean", false)[0].label === "Clean",
  );
  check(
    "repost",
    "the clean prompt counts the links it will clean",
    cleanPromptText("https://a.example/?utm_source=1 https://b.example/?id=2").endsWith(
      "your link?",
    ) &&
      cleanPromptText("https://a.example/?utm_source=1 https://b.example/?fbclid=2").endsWith(
        "your links?",
      ),
  );
}

/** A stand-in component collector: "end" fires once, on the first stop. */
type FakeCollector = EventEmitter & { stop: (reason?: string) => void };

/**
 * Builds a {@link FakeCollector}, which ends the way discord.js's does: once,
 * with the reason it was stopped for.
 * @returns The collector.
 */
function fakeCollector(): FakeCollector {
  let ended = false;
  const collector: FakeCollector = Object.assign(new EventEmitter(), {
    stop: (reason = "user") => {
      if (ended) return;
      ended = true;
      collector.emit("end", new Map(), reason);
    },
  });
  return collector;
}

/**
 * Runs one prompt to its end in a stub channel and reports what became of it.
 * The collector clicks (or not) and ends on the next tick, as Discord's would
 * after a click or a timeout.
 * @param opts - Prompt options under test.
 * @param click - Button the author presses, or null to let it run out.
 * @returns "deleted", "stripped" (buttons removed, text left) or "untouched".
 */
async function promptFate(
  opts: Parameters<typeof requestChoice>[3],
  click: string | null,
): Promise<"deleted" | "stripped" | "untouched"> {
  let fate: "deleted" | "stripped" | "untouched" = "untouched";
  const author = { id: "u1" };
  const msg = {
    id: "prompt1",
    delete: async () => {
      fate = "deleted";
    },
    edit: async () => {
      if (fate === "untouched") fate = "stripped";
    },
    createMessageComponentCollector: () => {
      const collector = fakeCollector();
      setImmediate(() => {
        if (click)
          collector.emit("collect", { customId: click, user: author, update: async () => {} });
        collector.stop("time");
      });
      return collector;
    },
  };
  const channel = {
    id: "c1",
    guildId: "__smoketest__",
    send: async () => msg,
  } as unknown as GuildTextBasedChannel;
  try {
    await requestChoice(channel, author as never, [{ id: "no", label: "No", style: 4 }], opts);
  } finally {
    rmSync(path.join(ROOT, "data", "__smoketest__"), { recursive: true, force: true });
  }
  return fate;
}

/**
 * Verifies a finished prompt leaves the chat, whatever the delay setting: the
 * question means nothing once answered. Only a caller that asks to keep it
 * (the definitions question) keeps it, with the buttons stripped.
 * @returns A promise that resolves once every case has run.
 */
async function checkPromptCleanup(): Promise<void> {
  check(
    "approval",
    "an answered prompt is deleted",
    (await promptFate({ grace: 10_000 }, "no")) === "deleted",
  );
  check(
    "approval",
    "an answered no-timeout prompt is deleted too",
    (await promptFate({ grace: "disabled" }, "no")) === "deleted",
  );
  check(
    "approval",
    "an expired no-timeout prompt is deleted",
    (await promptFate({ grace: "disabled" }, null)) === "deleted",
  );
  check(
    "approval",
    "a prompt asked to stay keeps its text",
    (await promptFate({ grace: "disabled", autoDelete: false }, "no")) === "stripped",
  );
}

/**
 * Verifies a click sent just before the deadline but arriving after it still
 * counts, so a countdown's last-second "No" does not move the link, and that
 * the buttons come off at the deadline itself.
 * @returns A promise that resolves once the case has run.
 */
async function checkLateClick(): Promise<void> {
  const grace = 20;
  const author = { id: "u1" };
  const events: string[] = [];
  let listenFor = 0;
  const msg = {
    id: "prompt-late",
    delete: async () => void events.push("deleted"),
    edit: async () => void events.push("stripped"),
    createMessageComponentCollector: (opts: { time: number }) => {
      listenFor = opts.time;
      const collector = fakeCollector();
      // Lands after the deadline, inside the late window
      setTimeout(() => {
        events.push("click");
        collector.emit("collect", { customId: "no", user: author, update: async () => {} });
        collector.stop("time");
      }, grace + 30);
      return collector;
    },
  };
  const channel = {
    id: "c1",
    guildId: "__smoketest__",
    send: async () => msg,
  } as unknown as GuildTextBasedChannel;
  try {
    const outcome = await requestChoice(
      channel,
      author as never,
      [{ id: "no", label: "No", style: 4 }],
      { grace },
    );
    check(
      "approval",
      "a click arriving just after the deadline still counts",
      outcome.choice === "no" && listenFor > grace,
    );
    check(
      "approval",
      "buttons come off at the deadline, before a late click lands",
      events[0] === "stripped" && events[1] === "click",
    );
  } finally {
    rmSync(path.join(ROOT, "data", "__smoketest__"), { recursive: true, force: true });
  }
}

/** Numbers the stub prompts {@link promptChannel} posts. */
let promptSeq = 0;

/**
 * Builds a stub channel whose one prompt message uses the given collector.
 * @param collector - The collector the prompt gets.
 * @param onDelete - Called when the prompt is deleted.
 * @returns The channel to pass to requestChoice.
 */
function promptChannel(collector: FakeCollector, onDelete = (): void => {}): GuildTextBasedChannel {
  promptSeq += 1;
  const msg = {
    // Unique per prompt: open prompts are tracked by message ID
    id: `prompt-${promptSeq}`,
    delete: async () => onDelete(),
    edit: async () => {},
    createMessageComponentCollector: () => collector,
  };
  return {
    id: "c1",
    guildId: "__smoketest__",
    send: async () => msg,
  } as unknown as GuildTextBasedChannel;
}

/**
 * Verifies deleting the message a prompt asks about closes the prompt, and that
 * a countdown reads that as no rather than as running out.
 * @returns A promise that resolves once the case has run.
 */
async function checkPromptSourceGone(): Promise<void> {
  const author = { id: "u1" };
  let deleted = false;
  const collector = fakeCollector();
  const channel = promptChannel(collector, () => {
    deleted = true;
  });
  try {
    const pending = requestChoice(channel, author as never, [{ id: "no", label: "No", style: 4 }], {
      grace: 30_000,
      sourceMessageId: "orig-source",
    });
    await new Promise((resolve) => setImmediate(resolve));
    const stopped = stopPromptForSource("orig-source");
    const outcome = await pending;
    const countdown: ApprovalPlan = {
      autoApprove: false,
      timeoutMs: 30_000,
      persistIndefinitely: false,
      approveOnTimeout: true,
      promptText: "",
    };
    check(
      "approval",
      "deleting the message closes its prompt",
      stopped && deleted && outcome.interrupted === true,
    );
    check(
      "approval",
      "a countdown does not move a deleted message",
      !isApproved(countdown, outcome),
    );
    check(
      "approval",
      "a message with no prompt has nothing to close",
      !stopPromptForSource("orig-source"),
    );

    // Two questions about one message: deleting it closes both, unless the
    // bot is the one deleting it
    const ask = (collector: FakeCollector, source: string): ReturnType<typeof requestChoice> =>
      requestChoice(
        promptChannel(collector),
        author as never,
        [{ id: "no", label: "No", style: 4 }],
        {
          grace: 30_000,
          sourceMessageId: source,
        },
      );
    const pair = [fakeCollector(), fakeCollector()];
    const asked = pair.map((c) => ask(c, "orig-both"));
    await new Promise((resolve) => setImmediate(resolve));
    const closedBoth = stopPromptForSource("orig-both");
    const bothInterrupted = (await Promise.all(asked)).every((o) => o.interrupted === true);
    check(
      "approval",
      "deleting a message closes every question about it",
      closedBoth && bothInterrupted,
    );

    const own = fakeCollector();
    const ownAsked = ask(own, "orig-own");
    await new Promise((resolve) => setImmediate(resolve));
    markOwnDeletion("orig-own");
    const ownStopped = stopPromptForSource("orig-own");
    own.stop("time");
    await ownAsked;
    check("approval", "the bot's own delete leaves other questions open", !ownStopped);
  } finally {
    rmSync(path.join(ROOT, "data", "__smoketest__"), { recursive: true, force: true });
  }
}

/**
 * Verifies a go-ahead keeps the prompt up as a progress note until the caller
 * dismisses it, whether it came from a click or a countdown running out, and
 * that shutdown still takes a held prompt down.
 * @returns A promise that resolves once every case has run.
 */
async function checkHeldPrompt(): Promise<void> {
  const author = { id: "u1" };
  const guild = "__smoketest__";
  const isOpen = (id: string): boolean => {
    const file = path.join(ROOT, "data", guild, OPEN_PROMPTS_FILE);
    return existsSync(file) && id in (JSON.parse(readFileSync(file, "utf-8")) as object);
  };
  /**
   * Runs one held prompt up to its resolution.
   * @param id - Prompt message ID.
   * @param end - Ends it: a click, or running out.
   * @returns What became of the prompt, and the outcome.
   */
  const run = async (
    id: string,
    end: (collector: FakeCollector) => void,
  ): Promise<{
    texts: string[];
    deleted: () => boolean;
    outcome: Awaited<ReturnType<typeof requestChoice>>;
  }> => {
    const texts: string[] = [];
    let deleted = false;
    const collector = fakeCollector();
    const msg = {
      id,
      delete: async () => {
        deleted = true;
      },
      edit: async (o: { content?: string }) => {
        if (o.content) texts.push(o.content);
      },
      createMessageComponentCollector: () => collector,
    };
    const channel = { id: "c1", guildId: guild, send: async () => msg };
    const pending = requestChoice(
      channel as unknown as GuildTextBasedChannel,
      author as never,
      [
        { id: "yes", label: "Move", style: 3 },
        { id: "no", label: "Cancel", style: 4 },
      ],
      { grace: 30_000, holdPrompt: { yes: "Moving..." }, holdOnTimeout: "Moving..." },
    );
    await new Promise((resolve) => setImmediate(resolve));
    end(collector);
    return { texts, deleted: () => deleted, outcome: await pending };
  };

  try {
    let clickText: string | undefined;
    const clicked = await run("held-click", (collector) => {
      collector.emit("collect", {
        customId: "yes",
        user: author,
        update: async (o: { content?: string }) => {
          clickText = o.content;
        },
      });
    });
    check(
      "approval",
      "a go-ahead click swaps in the progress text and leaves the prompt up",
      clicked.outcome.choice === "yes" &&
        clickText === "Moving..." &&
        !clicked.deleted() &&
        isOpen("held-click"),
    );
    await clicked.outcome.dismiss();
    check(
      "approval",
      "dismissing a held prompt deletes and forgets it",
      clicked.deleted() && !isOpen("held-click"),
    );

    const ranOut = await run("held-timeout", (collector) => collector.stop("time"));
    check(
      "approval",
      "a countdown running out shows the progress text and holds",
      ranOut.texts.includes("Moving...") && !ranOut.deleted(),
    );
    // Shutdown waits for a held prompt's move to finish and dismiss it
    const closing = closeOpenPrompts(1_000);
    await new Promise((resolve) => setImmediate(resolve));
    const waited = !ranOut.deleted();
    await ranOut.outcome.dismiss();
    const left = await closing;
    check(
      "approval",
      "shutdown waits for a held prompt's move, then it is gone",
      waited && left === 0 && ranOut.deleted() && !isOpen("held-timeout"),
    );

    const refused = await run("held-no", (collector) => {
      collector.emit("collect", { customId: "no", user: author, update: async () => {} });
    });
    check("approval", "a refusal is not held", refused.deleted() && !isOpen("held-no"));
  } finally {
    rmSync(path.join(ROOT, "data", guild), { recursive: true, force: true });
  }
}

/**
 * Verifies a click from someone other than the poster is answered privately
 * and leaves the prompt open for the poster.
 * @returns A promise that resolves once the case has run.
 */
async function checkStrangerClick(): Promise<void> {
  const author = { id: "u1" };
  let strangerAnswered = false;
  const collector = fakeCollector();
  let endReason: string | null = null;
  collector.on("end", (_c: unknown, reason: string) => {
    endReason ??= reason;
  });
  try {
    const pending = requestChoice(
      promptChannel(collector),
      author as never,
      [{ id: "no", label: "No", style: 4 }],
      { grace: 30_000 },
    );
    await new Promise((resolve) => setImmediate(resolve));
    collector.emit("collect", {
      customId: "no",
      user: { id: "u2" },
      deferred: false,
      replied: false,
      reply: async () => {
        strangerAnswered = true;
      },
    });
    await new Promise((resolve) => setImmediate(resolve));
    const stillOpen = endReason === null;
    collector.stop("time");
    const outcome = await pending;
    check(
      "approval",
      "someone else's click is answered and leaves the prompt open",
      strangerAnswered && stillOpen && outcome.choice === null,
    );
  } finally {
    rmSync(path.join(ROOT, "data", "__smoketest__"), { recursive: true, force: true });
  }
}

/**
 * Verifies a prompt still open at shutdown is closed and tidied away rather
 * than left in the channel with dead buttons, and that one stranded by a crash
 * is taken down at the next start.
 * @returns A promise that resolves once every case has run.
 */
async function checkPromptShutdown(): Promise<void> {
  const guild = "__smoketest__";
  const stored = (): Record<string, unknown> => {
    const file = path.join(ROOT, "data", guild, OPEN_PROMPTS_FILE);
    return existsSync(file)
      ? (JSON.parse(readFileSync(file, "utf-8")) as Record<string, unknown>)
      : {};
  };
  try {
    // A prompt that never ends on its own: only stop() closes it, as only
    // shutdown would.
    let fate = "untouched";
    const author = { id: "u1" };
    const collector = Object.assign(new EventEmitter(), {
      stop: (reason: string) => collector.emit("end", new Map(), reason),
    });
    const msg = {
      id: "prompt-live",
      delete: async () => {
        fate = "deleted";
      },
      edit: async () => {},
      createMessageComponentCollector: () => collector,
    };
    const channel = {
      id: "c1",
      guildId: guild,
      send: async () => msg,
    } as unknown as GuildTextBasedChannel;
    const pending = requestChoice(channel, author as never, [{ id: "no", label: "No", style: 4 }], {
      grace: 30_000,
    });
    await new Promise((resolve) => setImmediate(resolve));
    check("approval", "an open prompt is recorded on disk", "prompt-live" in stored());

    const left = await closeOpenPrompts(1_000);
    const outcome = await pending;
    check(
      "approval",
      "shutdown closes an open prompt and tidies it away",
      left === 0 && fate === "deleted" && outcome.interrupted === true,
    );
    check("approval", "a closed prompt is dropped from disk", !("prompt-live" in stored()));
    check(
      "approval",
      "closing with nothing open resolves at once",
      (await closeOpenPrompts(1_000)) === 0,
    );

    // Left on disk by a crash: no live handle, just the record.
    const handled: string[] = [];
    const message = (id: string): { delete: () => Promise<void>; edit: () => Promise<void> } => ({
      delete: async () => void handled.push(`${id}:deleted`),
      edit: async () => void handled.push(`${id}:stripped`),
    });
    trackPrompt(guild, "stale-a", { channelId: "c1", autoDelete: true }, null);
    trackPrompt(guild, "stale-b", { channelId: "c1", autoDelete: false }, null);
    trackPrompt(guild, "stale-gone", { channelId: "c1", autoDelete: true }, null);
    const client = {
      channels: {
        fetch: async () => ({
          isTextBased: () => true,
          messages: {
            fetch: async (id: string) => {
              if (id === "stale-gone") throw new Error("Unknown Message");
              return message(id);
            },
          },
        }),
      },
    } as unknown as Client;
    const swept = await sweepStalePrompts(client, [guild]);
    check(
      "approval",
      "a prompt stranded by a crash is taken down at startup",
      swept === 2 && handled.includes("stale-a:deleted") && handled.includes("stale-b:stripped"),
    );
    check(
      "approval",
      "the sweep clears what it handled, gone or not",
      Object.keys(stored()).length === 0,
    );
  } finally {
    rmSync(path.join(ROOT, "data", guild), { recursive: true, force: true });
  }
}

/**
 * Verifies only a real, recent edit reopens a message for the media workflow.
 * Discord fires messageUpdate on old messages for pins, threads and embed
 * refreshes; an uncached one has no old text to compare, so without this a
 * years-old link gets moved out from under its poster.
 */
function checkEditFreshness(): void {
  const now = Date.UTC(2026, 9, 9, 4, 35);
  check("edits", "a just-made edit counts", isFreshEdit(now - 2_000, now));
  check("edits", "an update with no edit behind it is ignored", !isFreshEdit(null, now));
  check(
    "edits",
    "an edit from long ago is ignored",
    !isFreshEdit(Date.UTC(2024, 9, 13, 9, 14), now),
  );
}

/**
 * Verifies /setmediachannel names every permission it needs before saving.
 * A channel the bot cannot post in silently breaks every move made afterwards.
 */
function checkMediaChannelPermissions(): void {
  const all = new PermissionsBitField([
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
  ]);
  check(
    "media-channel",
    "a fully permitted channel is accepted",
    missingMediaPermissions(all).length === 0,
  );

  const viewOnly = new PermissionsBitField([PermissionFlagsBits.ViewChannel]);
  check(
    "media-channel",
    "a channel the bot cannot post in names Send Messages",
    missingMediaPermissions(viewOnly).join() === "Send Messages",
  );

  const none = new PermissionsBitField();
  check(
    "media-channel",
    "a channel the bot cannot see names both permissions",
    missingMediaPermissions(none).length === 2,
  );
}

/**
 * Verifies a newly-joined server gets a folder it can be configured from,
 * without any of that switching the server off the global config. The
 * templates are inert by name: every loader asks for an exact filename, so a
 * template sitting beside it is never read.
 */
function checkGuildSeeding(): void {
  const guild = "__smoketest_seed__";
  const dir = path.join(ROOT, "data", guild);
  rmSync(dir, { recursive: true, force: true });
  try {
    const templates = readdirSync(path.join(ROOT, "data", "global")).filter((f) =>
      f.endsWith(TEMPLATE_SUFFIX),
    );
    check("seed", "there are templates in data/global to copy", templates.length > 0);

    const created = seedGuildData(guild);
    check("seed", "seeding creates the folder", existsSync(dir));
    check("seed", "seeding writes a readme", existsSync(path.join(dir, GUILD_README)));
    check(
      "seed",
      "seeding copies every global template",
      templates.every((t) => existsSync(path.join(dir, t))),
    );
    check("seed", "seeding reports what it wrote", created.length === templates.length + 1);

    // The trap the whole feature has to avoid: a live config name here would
    // stop the server falling back to data/global, whatever the file held.
    const live = [
      "words.json",
      "sounds.json",
      "responses.json",
      "insults.json",
      "definitions.json",
    ];
    check(
      "seed",
      "seeding creates no live config file",
      live.every((f) => !existsSync(path.join(dir, f))),
    );

    check("seed", "seeding again writes nothing", seedGuildData(guild).length === 0);

    // A template someone has started editing must survive the next sweep.
    const edited = path.join(dir, templates[0]!);
    writeFileSync(edited, "// edited by hand\n{}", "utf-8");
    seedGuildData(guild);
    check(
      "seed",
      "seeding never overwrites an existing file",
      readFileSync(edited, "utf-8").startsWith("// edited by hand"),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Builds the snowflake Discord would have minted at the given time.
 * @param epochMs - When the message was posted, in epoch ms.
 * @returns The message ID a post at that moment would carry.
 */
function snowflakeAt(epochMs: number): string {
  return String(BigInt(epochMs - 1_420_070_400_000) << 22n);
}

/**
 * Verifies the message-keyed stores prune themselves. An entry is only ever
 * released when its own message is deleted, which for most never happens, so
 * without an age rule both files grow for the life of the guild.
 */
function checkRetention(): void {
  const now = Date.now();
  const day = 24 * 60 * 60_000;

  const minted = now - 5 * day;
  check(
    "retention",
    "a snowflake reports the time it was minted",
    snowflakeTime(snowflakeAt(minted)) === minted,
  );
  check("retention", "a non-snowflake has no readable age", snowflakeTime("m1") === null);

  const fresh = snowflakeAt(now - day);
  const stale = snowflakeAt(now - 100 * day);
  const pruned = pruneByKeyAge({ [fresh]: 1, [stale]: 2, m1: 3 }, 90 * day, now);
  check(
    "retention",
    "pruning drops what is past the window and keeps the rest",
    pruned.dropped === 1 && pruned.kept[fresh] === 1 && pruned.kept[stale] === undefined,
  );
  check(
    "retention",
    "an entry with no readable age is kept",
    pruned.kept.m1 === 3 && Object.keys(pruned.kept).length === 2,
  );

  const guild = "__smoketest__";
  const record = {
    authorId: "u1",
    originalMessageId: "o1",
    sourceChannelId: "c1",
    repostChannelId: "c2",
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  const old = snowflakeAt(now - 200 * day);
  const recent = snowflakeAt(now);
  try {
    saveRepost(guild, old, record);
    saveRepost(guild, recent, record);
    check(
      "retention",
      "saving a repost drops the expired records",
      getRepost(guild, old) === undefined && getRepost(guild, recent) !== undefined,
    );
  } finally {
    rmSync(path.join(ROOT, "data", guild), { recursive: true, force: true });
  }

  try {
    recordReply(guild, old, { channelId: "c1", messageId: "r1" });
    recordReply(guild, recent, { channelId: "c1", messageId: "r2" });
    check(
      "retention",
      "recording a reply drops the expired links",
      takeReplies(guild, old).length === 0 && takeReplies(guild, recent).length === 1,
    );
  } finally {
    rmSync(path.join(ROOT, "data", guild), { recursive: true, force: true });
  }
}

/**
 * Verifies the repost store round-trips records on disk: what author-delete
 * looks up after a restart is exactly what the repost saved.
 */
function checkRepostStore(): void {
  const guild = "__smoketest__";
  const record = {
    authorId: "u1",
    originalMessageId: "o1",
    sourceChannelId: "c1",
    repostChannelId: "c2",
    stubMessageId: "s1",
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  try {
    saveRepost(guild, "m1", record);
    const loaded = getRepost(guild, "m1");
    check(
      "repost",
      "store round-trips a record",
      loaded?.authorId === "u1" && loaded.stubMessageId === "s1",
    );
    removeRepost(guild, "m1");
    check("repost", "store removes a record", getRepost(guild, "m1") === undefined);
  } finally {
    rmSync(path.join(ROOT, "data", guild), { recursive: true, force: true });
  }

  try {
    recordReply(guild, "t1", { channelId: "c1", messageId: "r1" });
    recordReply(guild, "t1", { channelId: "c1", messageId: "r2" });
    const taken = takeReplies(guild, "t1");
    check(
      "repost",
      "reply store links and releases bot replies",
      taken.length === 2 && taken[1].messageId === "r2" && takeReplies(guild, "t1").length === 0,
    );
  } finally {
    rmSync(path.join(ROOT, "data", guild), { recursive: true, force: true });
  }

  // Right-clicking either the moved post or the pointer stub has to reach the
  // same record - the stub match is a scan, so it is worth pinning down.
  try {
    saveRepost(guild, "m1", record);
    const viaPost = findRepostForMessage(guild, "m1");
    check(
      "repost",
      "lookup resolves the moved post",
      viaPost?.movedMessageId === "m1" && viaPost.record.authorId === "u1",
    );
    const viaStub = findRepostForMessage(guild, "s1");
    check(
      "repost",
      "lookup resolves the pointer stub to its post",
      viaStub?.movedMessageId === "m1" && viaStub.record.stubMessageId === "s1",
    );
    check(
      "repost",
      "lookup ignores an unrelated message",
      findRepostForMessage(guild, "nope") === undefined,
    );
  } finally {
    rmSync(path.join(ROOT, "data", guild), { recursive: true, force: true });
  }

  // The two right-click entries must register as message commands; a wrong
  // type silently never appears in the Apps menu.
  for (const [label, json] of [
    ["Edit", editPost.toJSON()],
    ["Delete", deletePost.toJSON()],
  ] as const) {
    check(
      "repost",
      `"${label}" registers as a message context command`,
      json.name === label && json.type === ApplicationCommandType.Message,
    );
  }
}

/** Throwaway guild for list/store checks; cleaned up in checkTrackers. */
const SMOKE_GUILD = "__smoketest__";

/**
 * Writes a known words.json for {@link SMOKE_GUILD} so list-driven checks are
 * self-contained (the real global words.json is gitignored and absent in CI).
 * Idempotent; the directory is removed at the end of checkTrackers.
 */
function writeSmokeWords(): void {
  const cfg = {
    types: {
      swear: { track: "swears" },
      slur: { track: "slurs", fuzzy: true },
      girls: { reaction: "💅", pool: "slang", fuzzy: true },
      british: { reaction: "🇬🇧", pool: "slang", fuzzy: true },
      llama: { reaction: "🦙", fuzzy: true, triggerEmoji: "🦙" },
    },
    words: {
      // Simple entries: plain strings.
      swear: ["fuck", "shitshow", "bender", "wanker"],
      // Advanced entries (benign stand-in for a slur with a spell-out
      // reaction), mixed with a simple one in the same list.
      slur: [{ word: "duck", category: "waterfowl", reaction: "nword" }, "goose"],
      girls: ["slay", "the girls are", "the girls arent"],
      // bender appears under two types on purpose (swear + british react).
      british: ["bender", "cheeky", "cant be arsed"],
      llama: ["llama"],
    },
  };
  // Written WITH comments and a trailing comma to exercise the tolerant
  // words.json parser (hand-edited files have both).
  const raw =
    "// smoke-test words config\n" +
    JSON.stringify(cfg, null, 2)
      .replace('"words": {', '"words": { // per-type lists')
      .replace('["llama"]', '["llama",]');
  mkdirSync(path.join(ROOT, "data", SMOKE_GUILD), { recursive: true });
  writeFileSync(path.join(ROOT, "data", SMOKE_GUILD, "words.json"), raw, "utf-8");
}

/**
 * Verifies the unified word config: types drive tracking and reactions, word
 * matching is fuzzy where configured, and the normaliser defeats the common
 * evasions (markdown, zero-width chars, Discord tokens, URLs).
 */
function checkReactions(): void {
  writeSmokeWords();
  const words = loadWords(SMOKE_GUILD);
  const hits = (text: string): boolean => countMatches(text, words.reactionList).size > 0;

  check("reactions", "reaction words compile", words.reactionList.patterns.length > 0);
  check(
    "reactions",
    "config with comments and trailing commas parses",
    parseJsonc<{ a: number[] }>('{ /* block */ "a": [1, 2,], } // line').a.length === 2 &&
      parseJsonc<{ a: string }>('{ "a": "not // a comment" }').a === "not // a comment",
  );
  check("reactions", "girls word matches stretched 'slaaay'", hits("slaaay queen"));
  check("reactions", "llama word matches 'what a llama'", hits("what a llama"));
  check(
    "reactions",
    "girls phrase matches 'the girls are fighting'",
    hits("the girls are fighting"),
  );
  check("reactions", "british word matches 'a cheeky cuppa'", hits("a cheeky cuppa"));
  check(
    "reactions",
    "apostrophes fold: \"can't be arsed\" matches 'cant be arsed'",
    hits("can't be arsed") && hits("can’t be arsed"),
  );
  check(
    "reactions",
    'girls phrase matches "the girls aren\'t fighting"',
    hits("the girls aren't fighting"),
  );
  check("reactions", "plain text matches nothing", !hits("nothing to see here"));
  check("reactions", "zero-width evasion folds: 'sl\\u200bay' still matches", hits("sl​ay"));
  check(
    "reactions",
    "custom emoji names don't trigger: <:slay:123456789>",
    !hits("<:slay:123456789>"),
  );
  check(
    "reactions",
    "mention IDs can't phantom-match: <@919191919191919191>",
    !hits("hello <@919191919191919191>"),
  );
  check(
    "reactions",
    "URL words don't trigger: https://slay.example.com",
    !hits("look at https://slay.example.com/queen"),
  );
  check("reactions", "bold-broken word folds: sl**ay**", hits("sl**ay**"));
  check("reactions", "spoilered word folds: ||slay||", hits("||slay||"));
  check(
    "reactions",
    "trailing '!' stays punctuation: 'Slay!!' still matches",
    hits("Slay!!") && hits("slay! queen"),
  );
  check(
    "reactions",
    "word-internal '!' still de-leets: 'the g!rls are'",
    hits("the g!rls are fighting"),
  );

  // Reaction specs: type defaults, pools, and word-level overrides.
  const slaySpecs = words.reactionSpecs.get("slay") ?? [];
  check(
    "reactions",
    "type default applies: slay > 💅 in the slang pool",
    slaySpecs.length === 1 && slaySpecs[0].value === "💅" && slaySpecs[0].pool === "slang",
  );
  const duckSpecs = words.reactionSpecs.get("duck") ?? [];
  check(
    "reactions",
    "word-level reaction overrides the type default",
    duckSpecs.length === 1 && duckSpecs[0].value === "nword" && duckSpecs[0].pool === undefined,
  );
  check(
    "reactions",
    "emoji trigger registered for 🦙",
    words.emojiTriggers.some((t) => t.emoji === "🦙" && t.spec.value === "🦙"),
  );

  // Pool resolution: pooled specs collapse to one pick, poolless all fire.
  const resolved = resolveReactions([
    { value: "💅", pool: "slang" },
    { value: "🇬🇧", pool: "slang" },
    { value: "🦙" },
    { value: "nword" },
  ]);
  check(
    "reactions",
    "pooled reactions collapse to one pick",
    resolved.length === 3 &&
      resolved.includes("🦙") &&
      resolved.includes("nword") &&
      resolved.includes("💅") !== resolved.includes("🇬🇧"),
  );

  // Spell-out reactions: letters in order; repeated characters are skipped.
  check(
    "reactions",
    "spell-out word becomes letter emojis",
    (phraseToEmojis("nword") ?? []).join(" ") === "🇳 🇼 🇴 🇷 🇩",
  );
  check("reactions", "repeated letters skip the spell-out", phraseToEmojis("cool") === null);
  check("reactions", "digits become keycaps", (phraseToEmojis("5b") ?? []).join(" ") === "5️⃣ 🇧");
  check(
    "reactions",
    "spaces are dropped from a phrase",
    (phraseToEmojis("5b to israel") ?? []).join("") === "5️⃣🇧🇹🇴🇮🇸🇷🇦🇪🇱",
  );
  check("reactions", "repeated digits skip the spell-out", phraseToEmojis("1488") === null);

  // Country flags: in order of mention, each once, longer names first
  const flags = (s: string): string => countryFlags(s).join(" ");
  check("flags", "an ISO code builds its flag", flagFor("nz") === "🇳🇿");
  check(
    "flags",
    "countries flag in order of mention, each once",
    flags("New Zealand, then the U.S.A., then nz again") === "🇳🇿 🇺🇸",
  );
  check(
    "flags",
    "short forms flag their country",
    flags("aus vs the U.K., then the uae and rsa") === "🇦🇺 🇬🇧 🇦🇪 🇿🇦",
  );
  check("flags", "a longer name wins over the one inside it", flags("papua new guinea") === "🇵🇬");
  check(
    "flags",
    "continent and food phrases flag nothing",
    flags("south america and a turkey sandwich, guinea pig") === "",
  );
  check(
    "flags",
    "names that are usually people or pronouns flag nothing",
    flags("us jordan georgia") === "",
  );
  check("flags", "chad flags the country", flags("off to chad") === "🇹🇩");
  check("flags", "american samoa is not plain Samoa", flags("american samoa") === "🇦🇸");
  check(
    "flags",
    "official names and dotted short forms flag",
    flags("russian federation") === "🇷🇺" && flags("back in the U.S. now") === "🇺🇸",
  );
  check(
    "flags",
    "skipped names flag through their long forms",
    flags("republic of georgia") === "🇬🇪" && flags("republic of guinea bissau") === "🇬🇼",
  );
  check(
    "flags",
    "republic of china is Taiwan, people's republic is China",
    flags("republic of china") === "🇹🇼" && flags("People's Republic of China") === "🇨🇳",
  );
  check(
    "flags",
    "territories and unions get their own flags",
    flags("us virgin islands") === "🇻🇮" &&
      flags("faroe islands") === "🇫🇴" &&
      flags("european union") === "🇪🇺",
  );
  check(
    "flags",
    "DPRK names flag North Korea, not Korea",
    flags("the DPRK") === "🇰🇵" && flags("Democratic People's Republic of Korea") === "🇰🇵",
  );
  check(
    "flags",
    "DRC names flag only the DRC",
    flags("democratic republic of congo") === "🇨🇩" && flags("Dominican Republic of Congo") === "🇨🇩",
  );
  check("flags", "accents and apostrophes are folded", flags("Côte d'Ivoire") === "🇨🇮");
  check("flags", "UK nations get their own flags", flags("england v wales") === "🏴󠁧󠁢󠁥󠁮󠁧󠁿 🏴󠁧󠁢󠁷󠁬󠁳󠁿");
  check(
    "flags",
    "a long list stops at the cap",
    countryFlags(
      "france spain italy germany poland greece norway sweden finland denmark iceland ireland",
    ).length === MAX_FLAGS,
  );
  check(
    "reactions",
    "over the reaction cap skips the spell-out",
    phraseToEmojis("abcdefghijklmnopqrstuvwxyz") === null,
  );
}

/**
 * Verifies the /setdelay conversion: seconds are stored as milliseconds (the
 * unit the approval pipeline expects), countdown is flagged, and an ask with
 * no seconds is the wait-as-long-as-allowed grace.
 */
function checkGrace(): void {
  const same = (a: object, b: object): boolean => JSON.stringify(a) === JSON.stringify(b);
  check(
    "grace",
    "ask 30 -> 30000 ms, no countdown",
    same(resolveDelay("ask", 30), { grace: 30_000, countdown: false }),
  );
  check(
    "grace",
    "ask with no seconds waits as long as allowed",
    same(resolveDelay("ask", null), { grace: "disabled", countdown: false }),
  );
  check(
    "grace",
    "countdown 20 -> 20000 ms, counting down",
    same(resolveDelay("countdown", 20), { grace: 20_000, countdown: true }),
  );
  check(
    "grace",
    "instant passes through",
    same(resolveDelay("instant"), { grace: "instant", countdown: false }),
  );
  const serverCountdown = resolvePlanFor({ grace: 20_000, countdown: true }, undefined, false);
  check(
    "grace",
    "a server countdown moves on silence, with countdown wording",
    serverCountdown?.approveOnTimeout === true &&
      serverCountdown.timeoutMs === 20_000 &&
      serverCountdown.promptText.includes("shortly"),
  );
  check(
    "grace",
    "a member's ask under a server countdown is worded as a question",
    resolvePlanFor({ grace: 20_000, countdown: true }, { mode: "ask", seconds: 10 }, false)
      ?.promptText === "Move your link to the media channel?",
  );
  check(
    "grace",
    "a server countdown leaves same-channel rewrites on their fixed prompt",
    resolvePlanFor({ grace: 20_000, countdown: true }, undefined, true)?.approveOnTimeout === false,
  );
}

/**
 * Verifies swear detection through the unified config: swear-typed words
 * compile into the swears track and hit in a sample sentence. Insults feed the
 * same counter, so they are checked here too.
 */
function checkSwears(): void {
  writeSmokeWords();
  const list = loadWords(SMOKE_GUILD).tracks.swears;
  check("swears", "swear track compiles from words.json", list.phrases.length > 0);
  const counts = countMatches("oh fuck this, what a shitshow", list);
  check("swears", "detects swears in a sentence", counts.size === 2);
  const insults = countMatches("you absolute bender and wanker", list);
  check(
    "swears",
    "insults count as swears",
    insults.get("bender") === 1 && insults.get("wanker") === 1,
  );
}

/**
 * Verifies the shared detection primitives and the slur tracker: phrases,
 * boundaries, fuzzy patterns, category roll-up, and a generic store round-trip
 * (under a throwaway guild that is cleaned up afterwards).
 */
function checkTrackers(): void {
  writeSmokeWords();
  const words = loadWords(SMOKE_GUILD);
  // Multi-word phrases and word boundaries (benign words; the slur list relies
  // on both for entries like "porch monkey" without matching inside words).
  check(
    "trackers",
    "detects multi-word phrases",
    countMatches("he is a couch potato today", {
      phrases: ["couch potato"],
      patterns: [],
      category: new Map(),
    }).get("couch potato") === 1,
  );
  check(
    "trackers",
    "respects word boundaries",
    countMatches("class", { phrases: ["lass"], patterns: [], category: new Map() }).size === 0,
  );
  // Regex patterns: obfuscation-resistant but boundary-safe (benign "duck").
  const duck = {
    phrases: [],
    patterns: [{ word: "duck", re: /(?<![\p{L}\p{N}])(?:d+u+ck)(?![\p{L}\p{N}])/giu }],
    category: new Map<string, string>(),
  };
  check(
    "trackers",
    "regex pattern matches obfuscation",
    countMatches("you ddduuuck mate", duck).get("duck") === 1,
  );
  check("trackers", "regex pattern respects boundaries", countMatches("abduck", duck).size === 0);

  // Category roll-up: which group is offended most (benign words).
  const groups = aggregateByCategory(
    { apple: 3, pear: 2, oak: 1 },
    new Map([
      ["apple", "fruit"],
      ["pear", "fruit"],
      ["oak", "tree"],
    ]),
  );
  check(
    "trackers",
    "aggregates counts by category",
    groups[0]?.category === "fruit" && groups[0]?.count === 5,
  );

  // Auto-generated fuzzy matching (catches stretched/obfuscated spellings):
  // the slur track compiles fuzzy per its type definition.
  check("trackers", "fuzzy generator uses run-length", wordToPattern("boot") === "b+o{2,}t+s*");
  check(
    "trackers",
    "fuzzy track matches a stretched word",
    countMatches("you absolute dddduuuck", words.tracks.slurs).get("duck") === 1,
  );
  check(
    "trackers",
    "fuzzy track still needs the whole word",
    countMatches("just abduck it", words.tracks.slurs).get("duck") === undefined,
  );
  check(
    "trackers",
    "slur track carries the category",
    words.tracks.slurs.category.get("duck") === "waterfowl",
  );
  check(
    "trackers",
    "simple string entries work alongside advanced ones",
    countMatches("a goose walked in", words.tracks.slurs).get("goose") === 1,
  );

  const guild = "__smoketest__";
  const other = "__smoketest_other__";
  try {
    incrementCounts(guild, SWEARS.storeFile, "u1", new Map([["bender", 2]]));
    check(
      "trackers",
      "store records a user total",
      getUserTotal(guild, SWEARS.storeFile, "u1") === 2,
    );
    check(
      "trackers",
      "store records a word total",
      getTopWords(guild, SWEARS.storeFile)[0]?.word === "bender",
    );

    // "buck" stands in for a word counted once and since taken off the list.
    const listed = listedIn(words.tracks.slurs);
    check(
      "trackers",
      "a word the list still matches is listed; one taken off it, or a phrase around one, is not",
      listed("duck") && listed("goose") && !listed("buck") && !listed("dumb goose"),
    );
    incrementCounts(
      guild,
      SLURS.storeFile,
      "u2",
      new Map([
        ["duck", 1],
        ["buck", 4],
      ]),
    );
    incrementCounts(guild, SLURS.storeFile, "u3", new Map([["buck", 9]]));
    const top = getTopUsers(guild, SLURS.storeFile, 10, listed);
    check(
      "trackers",
      "boards and totals leave out words no longer listed",
      getTopWords(guild, SLURS.storeFile, 10, listed)
        .map((r) => r.word)
        .join() === "duck" &&
        getUserTotal(guild, SLURS.storeFile, "u2", listed) === 1 &&
        top.length === 1 &&
        top[0]?.userId === "u2" &&
        top[0].total === 1 &&
        top[0].favourite === "duck",
    );
    check(
      "trackers",
      "a word no longer listed keeps its counts on disk",
      getUserTotal(guild, SLURS.storeFile, "u2") === 5 &&
        getUserTotal(guild, SLURS.storeFile, "u3") === 9,
    );

    // u2 is in both servers; the second server's list does not have "duck".
    incrementCounts(other, SLURS.storeFile, "u2", new Map([["goose", 3]]));
    incrementCounts(other, SLURS.storeFile, "u4", new Map([["duck", 7]]));
    const merged = readStores([guild, other], SLURS.storeFile, (id) =>
      id === guild ? listed : (word) => word === "goose",
    );
    const board = rankUsers(merged, 10);
    check(
      "trackers",
      "the global board adds a member's counts across servers, each by its own list",
      board.length === 1 &&
        board[0]?.userId === "u2" &&
        board[0].total === 4 &&
        merged.totals.goose === 3 &&
        merged.totals.duck === 1,
    );
  } finally {
    rmSync(path.join(ROOT, "data", guild), { recursive: true, force: true });
    rmSync(path.join(ROOT, "data", other), { recursive: true, force: true });
  }
}

/**
 * Verifies the reply chooser: silent within the cooldown, a pool entry after
 * it, and the spam entry once the threshold is hit.
 */
function checkSlurResponses(): void {
  const pool = ["A", "B"];
  check(
    "responder",
    "stays silent within cooldown",
    chooseReply(1, RESPONSE_COOLDOWN_MS - 1, pool, "ENOUGH", 0) === null,
  );
  check(
    "responder",
    "picks a pool entry after cooldown",
    chooseReply(1, RESPONSE_COOLDOWN_MS, pool, "ENOUGH", 1) === "B",
  );
  check(
    "responder",
    "escalates to the spam entry",
    chooseReply(RESPONSE_SPAM_THRESHOLD, RESPONSE_COOLDOWN_MS, pool, "ENOUGH", 0) === "ENOUGH",
  );
  check(
    "responder",
    "fills {user}/{count} placeholders",
    fillPlaceholders("{user} said a slur #{count}", "<@1>", 7) === "<@1> said a slur #7",
  );
  // Guild-wide reply limit: a full window refuses, and slots free up as the
  // oldest replies age out of it.
  const limit = { replies: 2, ms: 60_000 };
  check(
    "responder",
    "reply limit allows replies below the cap",
    checkReplyLimit([1_000], 2_000, limit).allowed,
  );
  check(
    "responder",
    "reply limit refuses a full window",
    !checkReplyLimit([1_000, 2_000], 3_000, limit).allowed,
  );
  const aged = checkReplyLimit([1_000, 30_000], 61_000, limit);
  check(
    "responder",
    "reply limit frees slots as replies age out",
    aged.allowed && aged.recent.join(",") === "30000",
  );
  // Tagged replies: generic always applies; a tagged reply only joins matching categories.
  const config = {
    responses: ["G", { content: "B", categories: ["black", "LGBT"] }],
    spam: "",
  };
  check(
    "responder",
    "pools generic + matching category",
    poolFor(config, ["black"]).join(",") === "G,B",
  );
  check(
    "responder",
    "shares one entry across categories",
    poolFor(config, ["LGBT"]).join(",") === "G,B",
  );
  check(
    "responder",
    "excludes non-matching category",
    poolFor(config, ["jewish"]).join(",") === "G",
  );
}

/** Which ways a fake message pings the bot, for {@link fakeMentionMessage}. */
interface MentionScenario {
  /** The author typed the bot's mention. */
  direct?: boolean;
  /** A role the bot holds was pinged. */
  viaRole?: boolean;
  /** The message pinged everyone. */
  everyone?: boolean;
  /** The message is a reply to the bot, carrying the implicit ping. */
  repliedUser?: boolean;
}

/**
 * Builds a message whose `mentions.has` behaves like discord.js: each ignore
 * option drops one way of being mentioned, and a direct mention survives them
 * all.
 * @param scenario - How the fake message pings the bot.
 * @returns A stand-in {@link Message} for {@link mentionsBot}.
 */
function fakeMentionMessage(scenario: MentionScenario): Message<true> {
  const has = (
    _user: unknown,
    options?: { ignoreRoles?: boolean; ignoreEveryone?: boolean; ignoreRepliedUser?: boolean },
  ): boolean =>
    Boolean(scenario.direct) ||
    (!options?.ignoreRoles && Boolean(scenario.viaRole)) ||
    (!options?.ignoreEveryone && Boolean(scenario.everyone)) ||
    (!options?.ignoreRepliedUser && Boolean(scenario.repliedUser));
  return { client: { user: { id: "bot" } }, mentions: { has } } as unknown as Message<true>;
}

/**
 * Verifies the mention comeback: only a deliberate ping at the bot earns one,
 * and the pool is read from insults.json alone - a file with an empty array
 * switches comebacks off, while no file at all leaves the next scope to answer.
 */
function checkMentions(): void {
  check("mentions", "a direct mention counts", mentionsBot(fakeMentionMessage({ direct: true })));
  check(
    "mentions",
    "a role the bot holds does not",
    !mentionsBot(fakeMentionMessage({ viaRole: true })),
  );
  check(
    "mentions",
    "an everyone ping does not",
    !mentionsBot(fakeMentionMessage({ everyone: true })),
  );
  check(
    "mentions",
    "a reply's implicit ping does not",
    !mentionsBot(fakeMentionMessage({ repliedUser: true })),
  );
  check("mentions", "an unrelated message does not", !mentionsBot(fakeMentionMessage({})));

  const dir = path.join(ROOT, "data", SMOKE_GUILD);
  try {
    rmSync(dir, { recursive: true, force: true });
    check("mentions", "no file means no pool", readInsults(SMOKE_GUILD) === null);

    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, INSULTS_FILE),
      JSON.stringify({ insults: ["{user} is a smoke-test poopy head."], spam: "enough" }),
      "utf-8",
    );
    const configured = readInsults(SMOKE_GUILD);
    check(
      "mentions",
      "a file supplies the pool and spam line",
      configured?.insults.join(",") === "{user} is a smoke-test poopy head." &&
        configured.spam === "enough",
    );

    // An empty array is a decision, not a missing file: it must resolve rather
    // than fall through to the next scope.
    writeFileSync(path.join(dir, INSULTS_FILE), JSON.stringify({ insults: [] }), "utf-8");
    check(
      "mentions",
      "an empty pool turns comebacks off",
      readInsults(SMOKE_GUILD)?.insults.length === 0,
    );

    // A file that is there counts, whatever it holds; only an absent one falls
    // through to the next scope.
    writeFileSync(path.join(dir, INSULTS_FILE), JSON.stringify({ spam: "enough" }), "utf-8");
    check(
      "mentions",
      "a file present but listing nothing still counts",
      readInsults(SMOKE_GUILD)?.insults.length === 0,
    );

    rmSync(path.join(dir, INSULTS_FILE), { force: true });
    check("mentions", "only an absent file falls through", readInsults(SMOKE_GUILD) === null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Builds a definitions config for the checks below: one entry whose words earn
 * a two-meaning prompt.
 * @param words - The trigger words for the entry.
 * @returns A {@link DefinitionsConfig} ready to compile or write out.
 */
function smokeDefinitions(words: string[]): DefinitionsConfig {
  return {
    entries: [
      {
        words,
        prompt: "{user} bird or bundle?",
        options: [
          { id: "bird", label: "Bird", reply: "A goose." },
          { id: "bundle", label: "Bundle", reply: "A bundle of sticks." },
        ],
      },
    ],
  };
}

/**
 * Verifies the "define your terms" prompt: which messages earn the question,
 * which entries are usable, and that the pool is read from definitions.json
 * alone - an empty list switches prompts off, while no file at all leaves the
 * next scope to answer.
 */
function checkDefinitions(): void {
  const compiled = compileEntries(smokeDefinitions(["goose"]));
  check(
    "definitions",
    "a listed word earns a prompt",
    matchEntry("what a goose", compiled) !== null,
  );
  check(
    "definitions",
    "an obfuscated spelling earns one too",
    matchEntry("what a g00se", compiled) !== null,
  );
  check(
    "definitions",
    "an unrelated message earns nothing",
    matchEntry("what a duck", compiled) === null,
  );
  check(
    "definitions",
    "the word inside a longer one does not count",
    matchEntry("gooseberry jam", compiled) === null,
  );
  check(
    "definitions",
    "the word only in a link does not count",
    matchEntry("https://example.com/goose", compiled) === null,
  );

  // One question per message: a message using two listed words must not stack
  // two prompts on the author.
  const two = compileEntries({
    entries: [
      ...smokeDefinitions(["goose"]).entries,
      { words: ["duck"], prompt: "?", options: [{ id: "d", label: "D", reply: "R" }] },
    ],
  });
  check(
    "definitions",
    "the first matching entry wins",
    matchEntry("a goose and a duck", two)?.words.join(",") === "goose",
  );

  check(
    "definitions",
    "an entry with no words is dropped",
    compileEntries({
      entries: [{ words: [], prompt: "?", options: [{ id: "a", label: "A", reply: "R" }] }],
    }).length === 0,
  );
  check(
    "definitions",
    "an entry with no meanings is dropped",
    compileEntries({ entries: [{ words: ["goose"], prompt: "?", options: [] }] }).length === 0,
  );

  // Discord refuses a row of more than five buttons, so the extras go rather
  // than the whole question.
  const many = compileEntries({
    entries: [
      {
        words: ["goose"],
        prompt: "?",
        options: Array.from({ length: MAX_OPTIONS + 2 }, (_, i) => ({
          id: `o${i}`,
          label: `O${i}`,
          reply: "R",
        })),
      },
    ],
  });
  check(
    "definitions",
    "options past the row cap are dropped, not the entry",
    many.length === 1 && many[0].entry.options.length === MAX_OPTIONS,
  );

  // The window follows /setdelay, but a question is not a reflex: seconds are
  // scaled up into minutes, and only "disabled" is taken at face value.
  check(
    "definitions",
    "a brisk /setdelay still leaves minutes to answer",
    promptWindow(10_000) === MIN_PROMPT_MS,
  );
  check(
    "definitions",
    "a longer /setdelay stretches the window",
    promptWindow(60_000) === 60_000 * PROMPT_GRACE_MULTIPLIER,
  );
  check(
    "definitions",
    "the longest /setdelay stretches to under an hour",
    promptWindow(300_000) === 50 * 60_000,
  );
  // /setdelay tops out at 300s, so only a hand-edited media_settings.json can
  // reach the cap - which is what it is there for.
  check(
    "definitions",
    "an absurd stored grace is capped short of never expiring",
    promptWindow(24 * 60 * 60_000) === MAX_PROMPT_MS,
  );
  check(
    "definitions",
    "/setdelay disabled means the question never expires",
    promptWindow("disabled") === "disabled",
  );
  check(
    "definitions",
    "/setdelay instant still asks, at the floor",
    promptWindow("instant") === MIN_PROMPT_MS,
  );
  check(
    "definitions",
    "an unset /setdelay falls back to the floor",
    promptWindow(undefined) === MIN_PROMPT_MS,
  );

  const dir = path.join(ROOT, "data", SMOKE_GUILD);
  try {
    rmSync(dir, { recursive: true, force: true });
    check("definitions", "no file means nothing is asked", readDefinitions(SMOKE_GUILD) === null);

    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, DEFINITIONS_FILE);
    writeFileSync(file, JSON.stringify(smokeDefinitions(["goose"])), "utf-8");
    check(
      "definitions",
      "a file supplies the entries",
      readDefinitions(SMOKE_GUILD)?.entries[0]?.words.join(",") === "goose",
    );

    // An empty array is a decision, not a missing file: it must resolve rather
    // than fall through to the next scope.
    writeFileSync(file, JSON.stringify({ entries: [] }), "utf-8");
    check(
      "definitions",
      "an empty list turns prompts off",
      readDefinitions(SMOKE_GUILD)?.entries.length === 0,
    );

    // A file that is there counts, whatever it holds; only an absent one falls
    // through to the next scope.
    writeFileSync(file, JSON.stringify({ prompt: "?" }), "utf-8");
    check(
      "definitions",
      "a file present but listing nothing still counts",
      readDefinitions(SMOKE_GUILD)?.entries.length === 0,
    );

    rmSync(file, { force: true });
    check(
      "definitions",
      "only an absent file falls through",
      readDefinitions(SMOKE_GUILD) === null,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Verifies which numbers earn a gallery link (five to nine digits, alone or
 * inside a sentence), that only a 200 from nhentai counts, and which bot
 * replies are open to a skull vote.
 * @returns A promise that resolves once every case has run.
 */
async function checkGalleries(): Promise<void> {
  const codes = (content: string): string => galleryCodes(content).join(",");
  check(
    "nhentai",
    "a short number alone is not a code",
    codes("1") === "" && codes(" 69\n") === "" && codes("123") === "" && codes("9999") === "",
  );
  check("nhentai", "a code alone counts", codes(" 682042\n") === "682042");
  check("nhentai", "nine digits are a code", codes("999999999") === "999999999");
  check(
    "nhentai",
    "a code inside a sentence counts",
    codes("go read 177013, trust me.") === "177013",
  );
  check(
    "nhentai",
    "every code in a message counts once",
    codes("12345 or 67890 or 12345") === "12345,67890",
  );
  check(
    "nhentai",
    "short numbers in a sentence are left alone",
    codes("2 of 100 in 2024, 9999 times") === "",
  );
  check("nhentai", "five digits in a sentence count", codes("try 10000 instead") === "10000");
  check(
    "nhentai",
    "a zero-padded number is not a code",
    codes("007") === "" && codes("007 and 0012345") === "",
  );
  check("nhentai", "ten digits are past any gallery", codes("1234567890") === "");
  check(
    "nhentai",
    "numbers in links, mentions, emoji and timestamps are not codes",
    codes(
      "https://x.com/a/status/123456 <@123456789> <:pog:123456789> <t:123456789:R> https://nhentai.net/g/54321/",
    ) === "",
  );
  check(
    "nhentai",
    "prices, decimals, grouped digits and units are not codes",
    codes("$12345 12345.67 12,345 12345k 12345%") === "",
  );
  check("nhentai", "a code ending a sentence still counts", codes("it was 54321.") === "54321");
  check(
    "nhentai",
    "at most five codes are looked up per message",
    galleryCodes("11111 22222 33333 44444 55555 66666").length === 5,
  );
  check(
    "nhentai",
    "the link names the gallery",
    galleryLink("12345") === "https://nhentai.net/g/12345/",
  );
  // The link and the code that earned it stay where they were posted
  check(
    "nhentai",
    "neither the code nor its link is media to move",
    !matchAny("12345") && !matchAny(galleryLink("12345")),
  );
  check(
    "nhentai",
    "the bot's link reply is open to a skull vote",
    isGalleryReply(galleryLink("12345")),
  );
  check(
    "nhentai",
    "a reply listing several links is open to a vote too",
    isGalleryReply(`${galleryLink("12345")}\n${galleryLink("67890")}`),
  );
  check(
    "nhentai",
    "a link with anything else in the message is not",
    !isGalleryReply(`see ${galleryLink("12345")}`) && !isGalleryReply("https://nhentai.net/"),
  );

  const api = (id: string): string => `https://nhentai.net/api/v2/galleries/${id}`;
  const net = stubFetch({
    [api("11111")]: () => new Response("{}", { status: 200 }),
    [api("22222")]: () => new Response("{}", { status: 404 }),
    [api("33333")]: () => new Response("", { status: 403 }),
  });
  check("nhentai", "a 200 means the gallery exists", await galleryExists("11111", net.fetchImpl));
  check("nhentai", "a 404 gets no link", !(await galleryExists("22222", net.fetchImpl)));
  check(
    "nhentai",
    "a challenge or block gets no link",
    !(await galleryExists("33333", net.fetchImpl)),
  );
  check("nhentai", "a failed lookup gets no link", !(await galleryExists("44444", net.fetchImpl)));
}

/**
 * Verifies the /gif rules: categories come from the word config, URLs are
 * validated, and add/remove enforce ownership and the per-category cap while
 * preserving the parts of responses.json the command does not own.
 */
function checkGifs(): void {
  writeSmokeWords();
  try {
    // Derived from the slur words rather than hardcoded: the smoke config
    // declares exactly one category. The real ten live in the gitignored
    // global words.json, which CI does not have.
    check(
      "gifs",
      "categories come from the word config, generic first",
      listCategories(SMOKE_GUILD).join(",") === "generic,waterfowl",
    );
  } finally {
    rmSync(path.join(ROOT, "data", SMOKE_GUILD), { recursive: true, force: true });
  }

  check("gifs", "accepts an https link", isValidGifUrl("https://tenor.com/view/x-gif-1"));
  check("gifs", "rejects a non-url", !isValidGifUrl("notaurl"));
  check("gifs", "rejects a non-http scheme", !isValidGifUrl("ftp://example.com/x.gif"));

  const cats = ["generic", "waterfowl"];
  // A hand-written entry and a sibling key, so the checks below prove neither
  // is disturbed by an edit.
  const base: RawResponsesFile = {
    _comment: "keep me",
    types: { slur: { responses: ["hand-written"], spam: "ENOUGH" } },
  };
  const add = (
    raw: RawResponsesFile,
    url: string,
    id: string,
    category = "waterfowl",
    by = "u1",
  ): GifResult =>
    addGif({
      raw,
      category,
      validCategories: cats,
      url,
      addedBy: by,
      id,
      addedAt: "2026-01-01T00:00:00.000Z",
    });

  const added = add(base, "https://a.example/1.gif", "id1");
  check(
    "gifs",
    "add appends a tagged entry",
    added.ok && listGifs(added.config, "waterfowl").length === 1,
  );
  check(
    "gifs",
    "add preserves keys it does not own",
    added.ok && added.config._comment === "keep me" && added.config.types?.slur?.spam === "ENOUGH",
  );
  check(
    "gifs",
    "add leaves the hand-written entry alone",
    added.ok && listGifs(added.config).some((e) => e.content === "hand-written" && !e.id),
  );
  check(
    "gifs",
    "add rejects an unknown category",
    !add(base, "https://a.example/1.gif", "x", "nope").ok,
  );
  check("gifs", "add rejects a bad url", !add(base, "notaurl", "id2").ok);
  check(
    "gifs",
    "add rejects a duplicate in the same category",
    added.ok && !add(added.config, "https://a.example/1.gif", "id3").ok,
  );

  // Fill the category to the cap, then confirm the next one is turned away.
  let full: RawResponsesFile = base;
  for (let i = 0; i < MAX_PER_CATEGORY; i++) {
    const r = add(full, `https://a.example/${i}.gif`, `f${i}`);
    if (!r.ok) break;
    full = r.config;
  }
  check(
    "gifs",
    "add refuses once the category is full",
    listGifs(full, "waterfowl").length === MAX_PER_CATEGORY &&
      !add(full, "https://a.example/extra.gif", "over").ok,
  );

  const owned = added.ok ? added.config : base;
  check("gifs", "remove refuses someone else's entry", !removeGif(owned, "id1", "u2", false).ok);
  check("gifs", "admin removes someone else's entry", removeGif(owned, "id1", "u2", true).ok);
  check("gifs", "remove refuses an unknown id", !removeGif(owned, "nosuch", "u1", true).ok);

  const removed = removeGif(owned, "id1", "u1", false);
  check(
    "gifs",
    "owner removes their own entry",
    removed.ok && listGifs(removed.config, "waterfowl").length === 0,
  );
  // The curated entries have no id, so nothing the command does can reach them.
  check(
    "gifs",
    "remove leaves the hand-written entry in place",
    removed.ok && listGifs(removed.config).some((e) => e.content === "hand-written"),
  );
}

/**
 * Verifies per-member move preferences: how a stored choice resolves into an
 * approval plan, how admin bounds clamp it on read, how silence is read under
 * each mode, and that the store round-trips. Cross-channel moves only - the
 * same-channel rewrite must ignore preferences entirely.
 */
function checkMemberPrefs(): void {
  const guild = "__smoketest__";
  const guildDefault: MediaSettings = { grace: 10_000 };

  check(
    "prefs",
    "no stored preference leaves the guild default",
    resolvePlanFor(guildDefault, undefined, false)?.timeoutMs === 10_000,
  );
  check(
    "prefs",
    "instant moves without prompting",
    resolvePlanFor({ grace: "disabled" }, { mode: "instant" }, false)?.autoApprove === true,
  );

  const countdown = resolvePlanFor(guildDefault, { mode: "countdown", seconds: 30 }, false);
  check(
    "prefs",
    "countdown counts silence as approval",
    countdown?.autoApprove === false &&
      countdown.approveOnTimeout === true &&
      countdown.timeoutMs === 30_000,
  );

  const ask = resolvePlanFor(guildDefault, { mode: "ask", seconds: 15 }, false);
  check(
    "prefs",
    "ask needs a click and never approves on timeout",
    ask?.autoApprove === false && ask.approveOnTimeout === false && ask.timeoutMs === 15_000,
  );

  check(
    "prefs",
    "never skips the move entirely",
    resolvePlanFor(guildDefault, { mode: "never" }, false) === null,
  );

  // Bounds are applied on read, so tightening them reaches preferences that
  // were already saved under the looser limit.
  check(
    "prefs",
    "seconds clamp to the admin maximum on read",
    resolvePlanFor(
      { grace: 10_000, personal: { enabled: true, maxSeconds: 60, allowNever: true } },
      { mode: "countdown", seconds: 300 },
      false,
    )?.timeoutMs === 60_000,
  );
  check(
    "prefs",
    "never falls back to the guild default when it is not allowed",
    resolvePlanFor(
      { grace: 10_000, personal: { enabled: true, maxSeconds: 300, allowNever: false } },
      { mode: "never" },
      false,
    )?.timeoutMs === 10_000,
  );
  check(
    "prefs",
    "personal preferences switched off ignores a stored preference",
    resolvePlanFor(
      { grace: 10_000, personal: { enabled: false, maxSeconds: 300, allowNever: true } },
      { mode: "instant" },
      false,
    )?.autoApprove === false,
  );
  // A same-channel rewrite takes the preference only when it beats the fixed
  // 15s prompt; a tie, a longer wait or "never" leaves the prompt in force.
  check(
    "prefs",
    "same-channel instant rewrites without asking",
    resolvePlanFor(guildDefault, { mode: "instant" }, true)?.autoApprove === true,
  );
  check(
    "prefs",
    "same-channel takes a quicker ask",
    resolvePlanFor(guildDefault, { mode: "ask", seconds: 10 }, true)?.timeoutMs === 10_000,
  );
  check(
    "prefs",
    "same-channel keeps the prompt over a tie or a slower wait",
    resolvePlanFor(guildDefault, { mode: "ask", seconds: 15 }, true)?.timeoutMs === 15_000 &&
      resolvePlanFor(guildDefault, { mode: "countdown", seconds: 30 }, true)?.approveOnTimeout ===
        false,
  );
  check(
    "prefs",
    "same-channel ignores never",
    resolvePlanFor(guildDefault, { mode: "never" }, true)?.timeoutMs === 15_000,
  );

  // What /mydelay show reports: the preference after clamping, not the one
  // that was typed.
  check(
    "prefs",
    "clamping reports what is actually active",
    clampPref({ mode: "ask", seconds: 300 }, { enabled: true, maxSeconds: 20, allowNever: true })
      ?.seconds === 20 &&
      clampPref({ mode: "never" }, { enabled: true, maxSeconds: 20, allowNever: false }) ===
        undefined,
  );

  // A prompt that never reached the channel must not read as silent consent,
  // or a failed send would move the link on its own.
  const cd = resolvePlanFor(guildDefault, { mode: "countdown", seconds: 30 }, false)!;
  check(
    "prefs",
    "countdown treats an unsent prompt as leave it",
    isApproved(cd, { choice: null, prompted: false }) === false,
  );
  check(
    "prefs",
    "countdown moves when nobody cancels",
    isApproved(cd, { choice: null, prompted: true }) === true,
  );
  check(
    "prefs",
    "countdown stops on cancel",
    isApproved(cd, { choice: "no", prompted: true }) === false,
  );
  // Shutdown closing the prompt is not the countdown running out: a restart
  // must not move somebody's link for them.
  check(
    "prefs",
    "countdown cut short by shutdown leaves the link",
    isApproved(cd, { choice: null, prompted: true, interrupted: true }) === false,
  );
  const asked = resolvePlanFor(guildDefault, { mode: "ask", seconds: 15 }, false)!;
  check(
    "prefs",
    "ask approves only on yes",
    isApproved(asked, { choice: null, prompted: true }) === false &&
      isApproved(asked, { choice: "yes", prompted: true }) === true,
  );

  try {
    savePref(guild, "u1", { mode: "countdown", seconds: 45 });
    const loaded = loadPref(guild, "u1");
    check(
      "prefs",
      "store round-trips a member preference",
      loaded?.mode === "countdown" && loaded.seconds === 45,
    );
    clearPref(guild, "u1");
    check("prefs", "store clears a member preference", loadPref(guild, "u1") === undefined);
  } finally {
    rmSync(path.join(ROOT, "data", guild), { recursive: true, force: true });
  }

  check(
    "prefs",
    "a countdown choice keeps its seconds, instant carries none",
    resolvePref("countdown", 45).seconds === 45 && resolvePref("instant").seconds === undefined,
  );

  // Every /setdelay members option is optional, so an admin can tighten one
  // bound without restating the others.
  check(
    "prefs",
    "personal bounds change only what was supplied",
    JSON.stringify(
      mergePersonal(
        { enabled: true, maxSeconds: 300, allowNever: true },
        { enabled: null, maxSeconds: 60, allowNever: null },
      ),
    ) === JSON.stringify({ enabled: true, maxSeconds: 60, allowNever: true }),
  );

  const mine = myDelay.toJSON();
  const subs = (mine.options ?? [])
    .filter((o) => o.type === ApplicationCommandOptionType.Subcommand)
    .map((o) => o.name);
  check(
    "prefs",
    "/mydelay registers its subcommands",
    mine.name === "mydelay" &&
      ["instant", "countdown", "ask", "never", "show", "reset"].every((n) => subs.includes(n)),
  );
  // The two commands share their mode names, so a mode means one thing
  const serverSubs = (setDelay.toJSON().options ?? [])
    .filter((o) => o.type === ApplicationCommandOptionType.Subcommand)
    .map((o) => o.name);
  check(
    "prefs",
    "/setdelay uses the /mydelay mode names, plus members",
    ["instant", "countdown", "ask", "members"].every((n) => serverSubs.includes(n)) &&
      serverSubs.length === 4,
  );
}

/**
 * Verifies who sees what. Discord applies a command's default permissions
 * before dispatching it, which would shut the bot owner out of the very
 * commands the owner grant exists for, so no builder carries them and every
 * admin command is authorised at runtime instead. /help then has to do the
 * hiding, or it advertises commands a member can only be refused.
 */
function checkCommandVisibility(): void {
  const builders = [
    setDelay,
    setMediaChannel,
    calmDown,
    myDelay,
    swearsCommand,
    slursCommand,
    voiceCommand,
    autoJoin,
    kickCommand,
    joinCommand,
  ];
  // Registering any default permission would silently reinstate the gate the
  // owner grant cannot beat, so this is the invariant the rest rests on.
  check(
    "perms",
    "no command registers a default member permission",
    builders.every((b) => {
      const perms = b.toJSON().default_member_permissions;
      return perms === null || perms === undefined;
    }),
  );

  // A renamed command that keeps its requireAdmin call but drops out of
  // ADMIN_COMMANDS is open to everyone, and nothing else would say so.
  const names = new Set(builders.map((b) => b.toJSON().name));
  check(
    "perms",
    "every ADMIN_COMMANDS entry names a real command",
    ADMIN_COMMANDS.every((name) => names.has(name)),
  );
  check(
    "perms",
    "every ADMIN_SUBCOMMANDS key names a real command",
    Object.keys(ADMIN_SUBCOMMANDS).every((name) => names.has(name)),
  );

  // The gate the dispatcher calls, on the cases it has to tell apart.
  check("perms", "the gate catches a wholly admin command", needsAdmin("setdelay", "instant"));
  check("perms", "the gate catches an admin subcommand", needsAdmin("swears", "nuke"));
  check("perms", "the gate lets an open subcommand through", !needsAdmin("swears", "top"));
  check("perms", "the gate lets an open command with no subcommand through", !needsAdmin("help"));

  const asMember = buildHelpFields([setDelay.toJSON(), myDelay.toJSON()], false);
  const asAdmin = buildHelpFields([setDelay.toJSON(), myDelay.toJSON()], true);
  check(
    "perms",
    "/help hides admin commands from a member",
    !asMember.some((f) => f.name === "/setdelay") && asMember.some((f) => f.name === "/mydelay"),
  );
  check(
    "perms",
    "/help lists admin commands to an admin, marked",
    asAdmin.some((f) => f.name === "/setdelay 🔒") && asAdmin.some((f) => f.name === "/mydelay"),
  );

  // A command open to everyone bar one subcommand is filtered line by line.
  const swearsAsMember = buildHelpFields([swearsCommand.toJSON()], false)[0].value.split(/\r?\n/);
  check(
    "perms",
    "/help drops the admin subcommand of a shared command for a member",
    !swearsAsMember.some((line) => line.includes("nuke")) &&
      swearsAsMember.some((line) => line.includes("top")),
  );
  const swearsAsAdmin = buildHelpFields([swearsCommand.toJSON()], true)[0].value.split(/\r?\n/);
  check(
    "perms",
    "/help marks the admin subcommand of a shared command for an admin",
    swearsAsAdmin.some((line) => line.includes("nuke") && line.includes("🔒")) &&
      swearsAsAdmin.some((line) => line.includes("top") && !line.includes("🔒")),
  );
}

/**
 * Builds the error Discord returns when it refuses a response.
 * @param code - The API error code (10062 for an interaction it no longer knows).
 * @param message - The message Discord puts on it.
 * @returns An error shaped like the one discord.js throws for a refused request.
 */
function discordError(code: number, message: string): Error {
  return Object.assign(new Error(message), { code });
}

/** A stand-in interaction, plus readers for what was done to it. */
interface FakeInteraction {
  interaction: RepliableInteraction;
  /** Which response methods were called, in order. */
  calls: () => string[];
  /** The payload the last call carried. */
  payload: () => InteractionReplyOptions | undefined;
}

/**
 * Builds a fake repliable interaction with a scripted response.
 * @param outcome - Stands in for Discord's answer: resolves for an interaction
 * it still knows, rejects the way it refuses a dead one.
 * @param state - Whether the interaction has already been answered or deferred.
 * @param state.replied - It has been answered.
 * @param state.deferred - It is showing a deferral.
 * @returns The fake interaction and its readers.
 */
function fakeInteraction(
  outcome: () => Promise<unknown>,
  state: { replied?: boolean; deferred?: boolean } = {},
): FakeInteraction {
  const calls: string[] = [];
  let payload: InteractionReplyOptions | undefined;
  const record =
    (name: string) =>
    (sent: InteractionReplyOptions): Promise<unknown> => {
      calls.push(name);
      payload = sent;
      return outcome();
    };
  const interaction = {
    commandName: "setdelay",
    createdTimestamp: Date.now() - 4_000,
    deferred: state.deferred ?? false,
    replied: state.replied ?? false,
    isCommand: () => true,
    isMessageComponent: () => false,
    isModalSubmit: () => false,
    reply: record("reply"),
    followUp: record("followUp"),
    editReply: record("editReply"),
    // The webhook is the way back to an interaction acknowledged elsewhere, so
    // it answers on its own rather than off the scripted outcome.
    webhook: {
      send: (sent: InteractionReplyOptions): Promise<unknown> => {
        calls.push("webhook.send");
        payload = sent;
        return Promise.resolve({});
      },
    },
  };
  return {
    interaction: interaction as unknown as RepliableInteraction,
    calls: () => calls,
    payload: () => payload,
  };
}

/**
 * Verifies a full GIF list still fits one embed. Discord refuses a
 * description over 4096 characters outright, and the pool holds whatever
 * links people added, so 25 long ones would take the whole command down.
 */
function checkGifListLength(): void {
  const long = "https://media.tenor.com/" + "x".repeat(300) + ".gif";
  const entries = Array.from({ length: 25 }, (_, i) => ({
    content: long + i,
    categories: ["generic"],
    id: "id" + i,
    addedBy: "123456789012345678",
  }));

  const lines = buildListLines(entries);
  const description = lines.join("\n\n");
  check("gifs", "a long list fits the embed description cap", description.length <= 4096);
  check(
    "gifs",
    "a long list is cut short rather than refused",
    lines.length > 0 && lines.length < entries.length,
  );

  const short = entries.slice(0, 3).map((e) => ({ ...e, content: "https://x.gif" }));
  check("gifs", "a short list shows every entry", buildListLines(short).length === 3);
}

/**
 * Verifies a delete survives an acknowledgement Discord will not take. The
 * notice goes out before the delete - the caller may have right-clicked the
 * very post being removed, and an unanswered interaction shows as failed - so
 * a refused notice that threw would leave the post standing while telling the
 * author it was gone.
 * @returns A promise that resolves once the delete is checked.
 */
async function checkDeleteSurvivesRefusedNotice(): Promise<void> {
  const guild = "__smoketest__";
  try {
    saveRepost(guild, "moved1", {
      authorId: "u1",
      originalMessageId: "o1",
      sourceChannelId: "c1",
      repostChannelId: "c2",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    const interaction = {
      inGuild: () => true,
      guildId: guild,
      user: { id: "u1" },
      targetMessage: { id: "moved1", author: { id: "u1" } },
      createdTimestamp: Date.now() - 4_000,
      deferred: false,
      replied: false,
      isCommand: () => true,
      commandName: "Delete",
      isMessageComponent: () => false,
      isModalSubmit: () => false,
      // Discord has forgotten the interaction, so every response is refused.
      reply: () => Promise.reject(Object.assign(new Error("Unknown interaction"), { code: 10062 })),
      webhook: {
        send: () =>
          Promise.reject(Object.assign(new Error("Unknown interaction"), { code: 10062 })),
      },
      // The moved message is gone from the cache; the delete has to carry on
      // without it.
      client: {
        user: { id: "bot" },
        channels: { fetch: () => Promise.reject(new Error("Unknown Channel")) },
      },
    } as unknown as MessageContextMenuCommandInteraction;

    let threw = false;
    await handleDeletePostCommand(interaction).catch(() => {
      threw = true;
    });
    check("interactions", "a refused notice does not throw out of the delete", !threw);
    check(
      "interactions",
      "a refused notice still lets the delete run",
      getRepost(guild, "moved1") === undefined,
    );
  } finally {
    rmSync(path.join(ROOT, "data", guild), { recursive: true, force: true });
  }
}

/**
 * Verifies answering an interaction cannot throw, and that each state gets the
 * response that actually reaches the user. A rejection escaping an async
 * listener kills the bot: discord.js builds its client with captureRejections,
 * so the rejection comes back as the client's "error" event, and with nothing
 * listening Node takes the process down. Discord refusing a response is
 * routine - an interaction can expire before the gateway delivers it - so it
 * has to be logged and dropped instead.
 *
 * Every "does not throw" pair returns `true` from its catch, so the paired
 * "nothing was sent" check cannot be satisfied by the throw it is meant to be
 * independent of.
 * @returns A promise that resolves once the responses are checked.
 */
async function checkInteractionResponses(): Promise<void> {
  const expired = fakeInteraction(() => Promise.reject(discordError(10062, "Unknown interaction")));
  let threw = false;
  const sent = await respond(expired.interaction, { content: "⚠️ There was an error." }).catch(
    () => {
      threw = true;
      return true;
    },
  );
  check("interactions", "an expired interaction does not throw", !threw);
  check("interactions", "an expired interaction reports nothing was sent", !threw && !sent);

  // Nothing says a rejection is an Error, and reading a code off null throws.
  const bare = fakeInteraction(() => Promise.reject(null as unknown as Error));
  let bareThrew = false;
  const bareSent = await respond(bare.interaction, { content: "hi" }).catch(() => {
    bareThrew = true;
    return true;
  });
  check("interactions", "a rejection with no error object does not throw", !bareThrew);
  check(
    "interactions",
    "a rejection with no error object reports nothing sent",
    !bareThrew && !bareSent,
  );

  // Acknowledged already - a reply whose response was lost and retried looks
  // exactly like this - so the message still has somewhere to go.
  const acknowledged = fakeInteraction(() =>
    Promise.reject(discordError(40060, "Interaction has already been acknowledged")),
  );
  const acknowledgedSent = await respond(acknowledged.interaction, { content: "hi" });
  check(
    "interactions",
    "an already-acknowledged interaction falls back to the webhook",
    acknowledged.calls().includes("webhook.send"),
  );
  check("interactions", "the fallback follow-up counts as sent", acknowledgedSent);

  // Editing the deferral is the only thing that clears the "thinking" state.
  const deferred = fakeInteraction(() => Promise.resolve({}), { deferred: true });
  await respond(deferred.interaction, { content: "hi", flags: MessageFlags.Ephemeral });
  check(
    "interactions",
    "a deferred interaction is answered by editing the deferral",
    deferred.calls()[0] === "editReply",
  );
  check(
    "interactions",
    "the edit drops the flag the deferral already fixed",
    deferred.payload()?.flags === undefined,
  );

  const answered = fakeInteraction(
    () => Promise.reject(discordError(50013, "Missing Permissions")),
    { replied: true },
  );
  let answeredThrew = false;
  const answeredSent = await respond(answered.interaction, { content: "hi" }).catch(() => {
    answeredThrew = true;
    return true;
  });
  check(
    "interactions",
    "an answered interaction gets a follow-up",
    answered.calls()[0] === "followUp",
  );
  check("interactions", "a refused follow-up does not throw", !answeredThrew);
  check(
    "interactions",
    "a refused follow-up reports nothing was sent",
    !answeredThrew && !answeredSent,
  );

  const fresh = fakeInteraction(() => Promise.resolve({}));
  const freshSent = await respond(fresh.interaction, { content: "hi" });
  check("interactions", "an unanswered interaction gets a reply", fresh.calls()[0] === "reply");
  check("interactions", "a sent response reports it went out", freshSent);
}

/**
 * Verifies the compiled word config is reused between messages and still
 * picks up an edit. Every message compiles this config, so it is cached; a
 * cache that missed a hand edit would need a restart to take a new word.
 */
function checkWordsCache(): void {
  writeSmokeWords();
  const first = loadWords(SMOKE_GUILD);
  check(
    "trackers",
    "the compiled config is reused while the files are unchanged",
    loadWords(SMOKE_GUILD) === first,
  );

  const file = dataFilePath(SMOKE_GUILD, WORDS_FILE);
  const edited = readFileSync(file, "utf-8").replace('"goose"', '"goose", "gander"');
  writeFileSync(file, edited, "utf-8");
  const after = loadWords(SMOKE_GUILD);
  check("trackers", "an edited config is recompiled without a restart", after !== first);
  check(
    "trackers",
    "the edited list is what gets matched",
    countMatches("gander", after.tracks.slurs).size === 1,
  );

  writeSmokeWords();
}

/**
 * Verifies the deletion audit log drops what has aged out. Every append
 * rewrites the whole file, so an unpruned log makes each delete cost more
 * than the last.
 */
function checkDeletionLogPruning(): void {
  const at = (deletedAt: string): DeletionLogEntry => ({
    originalMessageId: "o1",
    originalChannelId: "c1",
    repostMessageId: "m1",
    repostChannelId: "c2",
    deletedAt,
  });
  const now = Date.parse("2026-08-26T00:00:00.000Z");
  const kept = pruneDeletionLog(
    [at("2026-01-01T00:00:00.000Z"), at("2026-08-01T00:00:00.000Z"), at("whenever")],
    now,
  );
  check("repost", "the audit log drops entries past the window", kept.length === 2);
  check(
    "repost",
    "the audit log keeps a recent entry",
    kept.some((e) => e.deletedAt === "2026-08-01T00:00:00.000Z"),
  );
  check(
    "repost",
    "the audit log keeps an entry it cannot date",
    kept.some((e) => e.deletedAt === "whenever"),
  );
}

/**
 * Verifies the env-driven settings are read where they are used rather than
 * captured at import. index.ts calls dotenv.config() in its body, and ESM
 * evaluates every import before that body runs, so a captured value is read
 * before .env has been loaded and the file can never set it. This test sets
 * the variables after both modules were imported, which is the same ordering.
 */
function checkEnvTiming(): void {
  const previousId = process.env.YOUR_ID;
  const previousFormat = process.env.LOG_FORMAT;
  const previousLevel = process.env.LOG_LEVEL;
  try {
    // A guild they do not own, without Manage Server: the owner grant is the
    // only branch that can allow them.
    const asOwner = {
      inGuild: () => true,
      user: { id: "424242424242424242" },
      guild: { ownerId: "000000000000000000" },
      memberPermissions: { has: () => false },
    } as unknown as ChatInputCommandInteraction;

    process.env.YOUR_ID = "424242424242424242";
    check("env", "the bot-owner grant reads YOUR_ID where it is used", isAdmin(asOwner));
    process.env.YOUR_ID = "999999999999999999";
    check("env", "someone who is not the owner is still refused", !isAdmin(asOwner));
    delete process.env.YOUR_ID;
    check("env", "an unset YOUR_ID grants nobody", !isAdmin(asOwner));

    process.env.LOG_FORMAT = "json";
    /**
     * Runs a logging call and collects every line it wrote, from both streams,
     * since warnings and errors go to stderr.
     * @param write - The logging to capture.
     * @returns The parsed records, in the order they were written.
     */
    const capture = (write: () => void): { level?: string; msg?: string }[] => {
      const lines: string[] = [];
      const realLog = console.log;
      const realError = console.error;
      console.log = (line: string): void => void lines.push(line);
      console.error = (line: string): void => void lines.push(line);
      try {
        write();
      } finally {
        console.log = realLog;
        console.error = realError;
      }
      return lines.map((line) => JSON.parse(line) as { level?: string; msg?: string });
    };
    const logger = createLogger("smoke");

    process.env.LOG_LEVEL = "debug";
    const debugOn = capture(() => logger.debug("visible"));
    check(
      "env",
      "the output format reads LOG_FORMAT where it is used",
      debugOn.length === 1 && debugOn[0]?.msg === "visible",
    );
    check("env", "LOG_LEVEL=debug lets a debug record through", debugOn[0]?.level === "debug");

    delete process.env.LOG_LEVEL;
    const unset = capture(() => {
      logger.debug("hidden");
      logger.info("shown");
    });
    check(
      "env",
      "with LOG_LEVEL unset, debug is held back and info still arrives",
      unset.length === 1 && unset[0]?.msg === "shown",
    );

    process.env.LOG_LEVEL = "warn";
    const warnOnly = capture(() => {
      logger.info("hidden");
      logger.warn("shown");
      logger.error("shown too");
    });
    check(
      "env",
      "LOG_LEVEL=warn drops info and keeps warn and error",
      warnOnly.map((r) => r.level).join() === "warn,error",
    );

    process.env.LOG_LEVEL = "loud";
    const nonsense = capture(() => {
      logger.debug("hidden");
      logger.info("shown");
    });
    check(
      "env",
      "an unknown LOG_LEVEL falls back to info",
      nonsense.length === 1 && nonsense[0]?.msg === "shown",
    );

    delete process.env.LOG_LEVEL;
    const withDetail = capture(() => logger.info("detailed", { a: 1 }, { b: 2 }))[0] as Record<
      string,
      unknown
    >;
    check(
      "env",
      "JSON carries detail fields even below debug",
      withDetail?.a === 1 && withDetail?.b === 2,
    );
  } finally {
    if (previousId === undefined) delete process.env.YOUR_ID;
    else process.env.YOUR_ID = previousId;
    if (previousFormat === undefined) delete process.env.LOG_FORMAT;
    else process.env.LOG_FORMAT = previousFormat;
    if (previousLevel === undefined) delete process.env.LOG_LEVEL;
    else process.env.LOG_LEVEL = previousLevel;
  }
}

/**
 * Verifies the pretty format: detail fields held back until debug, guilds
 * printed by name, values quoted only when a space would blur their edges,
 * and LOG_TIMESTAMPS switching the line's own timestamp.
 */
function checkPrettyLog(): void {
  const saved = {
    LOG_FORMAT: process.env.LOG_FORMAT,
    LOG_LEVEL: process.env.LOG_LEVEL,
    LOG_TIMESTAMPS: process.env.LOG_TIMESTAMPS,
    NO_COLOR: process.env.NO_COLOR,
  };
  /**
   * Runs a logging call and returns the one line it wrote to stdout.
   * @param write - The logging to capture.
   * @returns The line, or empty when nothing was written.
   */
  const line = (write: () => void): string => {
    const lines: string[] = [];
    const realLog = console.log;
    console.log = (text: string): void => void lines.push(text);
    try {
      write();
    } finally {
      console.log = realLog;
    }
    return lines[0] ?? "";
  };
  const logger = createLogger("smoke");
  const write = (): void =>
    logger.info(
      "playing clip",
      { guildId: "111", user: "vin diesel", matched: ["china"], clip: "asian/sting.wav" },
      { userId: "222", path: "/app/data/sounds/asian/sting.wav", gone: undefined },
    );
  try {
    process.env.LOG_FORMAT = "pretty";
    process.env.NO_COLOR = "1";
    process.env.LOG_TIMESTAMPS = "off";
    nameGuilds((id) => (id === "111" ? "Stinky Server" : undefined));

    delete process.env.LOG_LEVEL;
    const info = line(write);
    check(
      "log",
      "info prints the guild by name and leaves detail off",
      info.includes('guild="Stinky Server"') && !info.includes("guildId") && !info.includes("222"),
    );
    check(
      "log",
      "a value with a space is quoted and a one-item list goes bare",
      info.includes('user="vin diesel"') && info.includes("matched=china"),
    );
    check("log", "LOG_TIMESTAMPS=off leaves the timestamp off", info.startsWith("INFO "));

    process.env.LOG_LEVEL = "debug";
    const debug = line(write);
    check(
      "log",
      "debug adds the detail and keeps the raw guild ID",
      debug.includes("guildId=111") && debug.includes("userId=222") && debug.includes("path="),
    );
    check("log", "an undefined field is left off entirely", !debug.includes("gone="));

    process.env.LOG_TIMESTAMPS = "on";
    check(
      "log",
      "LOG_TIMESTAMPS=on prints one",
      /^\d{4}-\d\d-\d\dT/.test(line(() => logger.info("stamped"))),
    );

    check(
      "log",
      "a span reads as seconds to two places",
      seconds(1243) === "1.24s" && seconds(0) === "0.00s",
    );

    nameGuilds(() => undefined);
    check(
      "log",
      "a guild the lookup cannot name keeps its ID",
      line(() => logger.info("unnamed", { guildId: "333" })).includes("guildId=333"),
    );
  } finally {
    nameGuilds(() => undefined);
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

/* --------------------------------------------------------------- reporting */

/**
 * Verifies the voice DSP: the 48kHz stereo to 16kHz mono conversion, the gates
 * that decide whether an utterance is worth transcribing, and Discord's silence
 * frame. All pure, so none of it needs a model or a gateway.
 */
function checkVoiceAudio(): void {
  // Six interleaved samples collapse into one output sample, so a 12-sample
  // buffer must give exactly 2, each the mean of its group.
  const ramp = new Int16Array([1000, 2000, 3000, 4000, 5000, 6000, 100, 200, 300, 400, 500, 600]);
  const mono = downsampleToMono16k(ramp);
  check("voice/audio", "48k stereo downmixes 6:1 into 16k mono", mono.length === 2);
  check(
    "voice/audio",
    "each output sample is its group's mean",
    Math.abs(mono[0]! - 3500 / 32768) < 1e-6 && Math.abs(mono[1]! - 350 / 32768) < 1e-6,
  );

  const tail = downsampleToMono16k(new Int16Array(14));
  check("voice/audio", "a partial trailing group is dropped, not read past", tail.length === 2);

  const full = downsampleToMono16k(new Int16Array(6).fill(-32768));
  check("voice/audio", "full-scale input stays inside [-1, 1]", full[0]! >= -1 && full[0]! <= 1);

  // Node carves Buffers out of a shared pool, so a non-zero byteOffset is
  // routine and an Int16Array view over the raw ArrayBuffer would misread it.
  const pool = Buffer.alloc(10);
  pool.writeInt16LE(-1234, 4);
  pool.writeInt16LE(4321, 6);
  const offset = pool.subarray(4, 8);
  const parsed = pcmToInt16(offset);
  check(
    "voice/audio",
    "pcmToInt16 is correct on a non-zero byteOffset buffer",
    offset.byteOffset !== 0 && parsed[0] === -1234 && parsed[1] === 4321,
  );

  check("voice/audio", "rms of silence is 0", rms(new Float32Array(100)) === 0);
  check(
    "voice/audio",
    "rms of full scale is 1",
    Math.abs(rms(new Float32Array(50).fill(1)) - 1) < 1e-6,
  );

  check(
    "voice/audio",
    "utteranceVerdict rejects a short buffer",
    utteranceVerdict(MIN_UTTERANCE_SAMPLES - 1, 0.5) === "too-short",
  );
  check(
    "voice/audio",
    "utteranceVerdict rejects a silent buffer",
    utteranceVerdict(MIN_UTTERANCE_SAMPLES + 1, SILENCE_RMS / 2) === "silent",
  );
  check(
    "voice/audio",
    "utteranceVerdict keeps loud speech",
    utteranceVerdict(MIN_UTTERANCE_SAMPLES + 1, 0.2) === "keep",
  );

  // A quiet 0.2s word inside a 1.5s chunk: averaged over the whole chunk it
  // sits under the gate, but the window it falls in is well above it.
  const quietWord = new Float32Array(TARGET_RATE * 1.5);
  quietWord.fill(0.014, TARGET_RATE * 0.7, TARGET_RATE * 0.9);
  check(
    "voice/audio",
    "a quiet word in a long chunk averages under the gate",
    rms(quietWord) < SILENCE_RMS,
  );
  check(
    "voice/audio",
    "loudestWindowRms finds a quiet word in a long chunk",
    Math.abs(loudestWindowRms(quietWord) - 0.014) < 1e-6 &&
      utteranceVerdict(quietWord.length, loudestWindowRms(quietWord)) === "keep",
  );
  check(
    "voice/audio",
    "loudestWindowRms leaves steady near-silence silent",
    utteranceVerdict(
      TARGET_RATE * 1.5,
      loudestWindowRms(new Float32Array(TARGET_RATE * 1.5).fill(SILENCE_RMS / 3)),
    ) === "silent",
  );
  const shortBuffer = new Float32Array(LEVEL_WINDOW_SAMPLES / 2).fill(0.3);
  check(
    "voice/audio",
    "loudestWindowRms of a buffer shorter than a window is its rms",
    Math.abs(loudestWindowRms(shortBuffer) - rms(shortBuffer)) < 1e-6,
  );

  check(
    "voice/audio",
    "Discord's silence frame is recognised",
    isSilenceFrame(Buffer.from([0xf8, 0xff, 0xfe])) &&
      !isSilenceFrame(Buffer.from([0xf8, 0xff, 0xfe, 0x00])) &&
      !isSilenceFrame(Buffer.from([0x12, 0x34, 0x56])),
  );
}

/**
 * Verifies trigger compilation and both match tiers. The phonetic checks are
 * the important ones: they pin down that the tier is tolerant enough to catch a
 * Whisper mishearing and tight enough not to fire on ordinary speech.
 */
function checkVoiceSounds(): void {
  /**
   * Reads the first clip name off a compiled trigger backed by a literal list.
   * @param t - The matched trigger, or null.
   * @returns The clip name, or undefined.
   */
  const firstClip = (t: CompiledTrigger | null): string | undefined =>
    t && t.source.kind === "list" ? t.source.files[0] : undefined;

  /**
   * Takes one matching trigger, for the checks that care whether a transcript
   * matched at all rather than how many pools it reached.
   * @param text - The transcript.
   * @param sounds - The compiled config.
   * @returns The first match in config order, or null.
   */
  const matchTrigger = (text: string, sounds: CompiledSounds): CompiledTrigger | null =>
    matchTriggers(text, sounds)[0] ?? null;

  const config: SoundsConfig = {
    pools: {
      shutup: ["a.ogg", "b.ogg"],
      airhorn: ["horn.ogg"],
      empty: [],
    },
    ignore: ["thank you", "subscribe"],
    // On explicitly: the tier checks below are about the tier, not the default.
    phonetic: true,
    triggers: [
      { words: ["swag"], pool: "shutup" },
      { words: ["drip"], pool: "shutup" },
      { words: ["shut up"], pool: "airhorn" },
      { words: [], pool: "missing" },
      { words: [], pool: "shutup" },
      { words: ["blank"], pool: "empty" },
    ],
  };
  const compiled = compileSounds(config);

  check(
    "voice/sounds",
    "triggers with no words or no clips are dropped",
    compiled.triggers.length === 3,
  );

  // The case the whole schema exists for: several unrelated words, one audio.
  const swag = matchTrigger("that is proper swag", compiled);
  const drip = matchTrigger("look at that drip", compiled);
  check(
    "voice/sounds",
    "several distinct words share one pool",
    swag?.source.kind === "list" &&
      swag.source.files.join() === "a.ogg,b.ogg" &&
      drip?.source.kind === "list" &&
      drip.source.files.join() === "a.ogg,b.ogg",
  );

  check(
    "voice/sounds",
    "Whisper's punctuation and capitals still match",
    matchTrigger("SWAG! that's nice.", compiled) !== null,
  );
  check(
    "voice/sounds",
    "a longer word containing the trigger does not match",
    matchTrigger("he has a swagger about him", compiled) === null,
  );
  check(
    "voice/sounds",
    "a phrase matches both spaced and collapsed forms",
    firstClip(matchTrigger("just shut up", compiled)) === "horn.ogg" &&
      firstClip(matchTrigger("just shutup", compiled)) === "horn.ogg",
  );

  // Tier two: vowel-mangled mishearings hit ...
  check(
    "voice/sounds",
    "phonetic tier catches a vowel-mangled mishearing",
    matchTrigger("that is proper swig", compiled) !== null &&
      matchTrigger("that is proper sweg", compiled) !== null,
  );
  // ... while the guards keep it off ordinary speech. Without the first-letter
  // rule "trip" hits "drip"; without the common-word veto "sick" and "sock" hit
  // "swag". Both were measured, so both are pinned here.
  check(
    "voice/sounds",
    "phonetic tier ignores a voiced/unvoiced neighbour (trip vs drip)",
    matchTrigger("i went on a trip", compiled) === null,
  );
  check(
    "voice/sounds",
    "phonetic tier ignores common words (sick, sock, seek vs swag)",
    matchTrigger("i feel sick", compiled) === null &&
      matchTrigger("put on a sock", compiled) === null &&
      matchTrigger("go seek him out", compiled) === null,
  );
  check(
    "voice/sounds",
    "phonetic tier ignores a consonant-different word (slag, swap)",
    matchTrigger("that is slag", compiled) === null && matchTrigger("lets swap", compiled) === null,
  );

  // The trigger log names the word that fired, so a misfire like "chat" for
  // "chad" can be read off the file rather than guessed at.
  const heardSwag = matchTrigger("that is proper swag", compiled);
  const heardSwig = matchTrigger("that is proper swig", compiled);
  const heardShutup = matchTrigger("just shutup", compiled);
  check(
    "voice/sounds",
    "matchedWords names the exact word that fired",
    heardSwag !== null && matchedWords("that is proper swag", heardSwag).join() === "swag",
  );
  check(
    "voice/sounds",
    "matchedWords names the word as heard for a joined-up phrase",
    heardShutup !== null && matchedWords("just shutup", heardShutup).join() === "shutup",
  );
  check(
    "voice/sounds",
    "matchedWords names the heard word for a soundalike, not the trigger",
    heardSwig !== null && matchedWords("that is proper swig", heardSwig).join() === "swig",
  );

  const exactOnly = compileSounds({
    pools: { shutup: ["a.ogg"] },
    phonetic: false,
    triggers: [{ words: ["swag"], pool: "shutup" }],
  });
  check(
    "voice/sounds",
    "phonetic: false falls back to exact matching only",
    matchTrigger("proper swag", exactOnly) !== null &&
      matchTrigger("proper swig", exactOnly) === null,
  );

  // Off by default: in live use the tier fired "stfu" on "steve" and "badass"
  // on "boots" far more often than it caught a real mishearing.
  const byDefault = compileSounds({
    pools: { shutup: ["a.ogg"] },
    triggers: [{ words: ["stfu", "badass"], pool: "shutup" }],
  });
  check(
    "voice/sounds",
    "soundalike matching is off unless the config turns it on",
    matchTrigger("thank you steve", byDefault) === null &&
      matchTrigger("the big boots", byDefault) === null &&
      matchTrigger("just stfu", byDefault) !== null,
  );

  // A phrase is matched joined-up ("bequiet") in tier one, but that form must
  // not become a soundalike key: as one it fired on "booked" and "bucket".
  const phrase = compileSounds({
    pools: { shutup: ["a.ogg"] },
    phonetic: true,
    triggers: [{ words: ["be quiet", "twenty one"], pool: "shutup" }],
  });
  check(
    "voice/sounds",
    "a phrase gets no soundalike matching through its joined-up form",
    matchTrigger("i already booked it", phrase) === null &&
      matchTrigger("in a bucket", phrase) === null &&
      matchTrigger("look at tonton", phrase) === null &&
      matchTrigger("just bequiet", phrase) !== null,
  );

  check(
    "voice/sounds",
    "hallucinated filler is ignored",
    isIgnoredTranscript("Thank you.", compiled) && !isIgnoredTranscript("proper swag", compiled),
  );

  check(
    "voice/sounds",
    "pickOne wraps by index and refuses an empty set",
    pickOne(["a", "b", "c"], 4) === "b" && pickOne([], 0) === null,
  );

  // A word listed against two pools has to reach both, or config order decides
  // it once and the later pool never plays for that word.
  const shared = compileSounds({
    pools: { one: ["a.ogg"], two: ["b.ogg"], three: ["c.ogg"] },
    triggers: [
      { words: ["bruh"], pool: "one" },
      { words: ["bruh"], pool: "two" },
      { words: ["bruh"], pool: "one" },
      { words: ["other"], pool: "three" },
    ],
  });
  const bruh = matchTriggers("bruh moment", shared);
  check(
    "voice/sounds",
    "a word in several pools returns all of them",
    bruh.length === 2 && new Set(bruh.map((t) => poolKey(t.source))).size === 2,
  );
  check(
    "voice/sounds",
    "two triggers on one pool count once, so it is not weighted double",
    bruh.filter((t) => t.source.kind === "list" && t.source.files[0] === "a.ogg").length === 1,
  );
  check(
    "voice/sounds",
    "a word matches only its own pools",
    matchTriggers("other thing", shared).length === 1,
  );
  // Tier precedence survives the change from one match to many: a soundalike
  // never joins a roll that an exact hit already won.
  const tiers = compileSounds({
    pools: { exact: ["a.ogg"], near: ["b.ogg"] },
    triggers: [
      { words: ["drip"], pool: "exact" },
      { words: ["trip"], pool: "near", phonetic: true },
    ],
  });
  check(
    "voice/sounds",
    "an exact hit keeps soundalikes out of the roll",
    matchTriggers("look at that drip", tiers).length === 1,
  );

  // Ambient playback has no trigger to observe, so the schedule is the only
  // thing that can be pinned down.
  const amb = compileSounds({
    pools: { ambience: ["a.ogg", "b.ogg"], shutup: ["x.ogg"] },
    ambient: { pool: "ambience", minMinutes: 5, maxMinutes: 20 },
    triggers: [{ words: ["swag"], pool: "shutup" }],
  });
  check(
    "voice/ambient",
    "the ambient pool resolves to its clips and range",
    amb.ambient?.source.kind === "list" &&
      amb.ambient.source.files.join() === "a.ogg,b.ogg" &&
      amb.ambient?.minMs === 300_000 &&
      amb.ambient?.maxMs === 1_200_000,
  );
  check(
    "voice/ambient",
    "ambient is off without a block, and off for a missing pool",
    compileSounds({ pools: {}, triggers: [] }).ambient === null &&
      compileSounds({ pools: {}, ambient: {}, triggers: [] }).ambient === null,
  );
  check(
    "voice/ambient",
    "the delay spans the range and stays inside it",
    nextAmbientDelay(300_000, 1_200_000, 0) === 300_000 &&
      nextAmbientDelay(300_000, 1_200_000, 0.5) === 750_000 &&
      nextAmbientDelay(300_000, 1_200_000, 0.999999) <= 1_200_000,
  );
  // A zero or inverted range would otherwise fire as fast as clips finish.
  // The bot only joins a channel when something could play there. Counting
  // triggers alone would keep it out for a config that only wants atmosphere.
  check(
    "voice/ambient",
    "an ambient-only config is still worth joining for",
    hasSomethingToPlay(
      compileSounds({
        pools: { ambience: ["a.ogg"] },
        ambient: { pool: "ambience" },
        triggers: [],
      }),
    ) && !hasSomethingToPlay(compileSounds({ pools: {}, triggers: [] })),
  );
  check(
    "voice/ambient",
    "a zero or inverted range is clamped rather than obeyed",
    nextAmbientDelay(0, 0, 0.5) === AMBIENT_FLOOR_MS &&
      nextAmbientDelay(600_000, 60_000, 0) === 60_000 &&
      compileSounds({
        pools: { ambience: ["a.ogg"] },
        ambient: { pool: "ambience", minMinutes: 0, maxMinutes: 0 },
        triggers: [],
      }).ambient?.minMs === AMBIENT_FLOOR_MS,
  );

  // Background sounds are meant to be heard often enough to register as
  // atmosphere, so a config that names no range waits at most this long.
  check(
    "voice/ambient",
    "a config with no range waits ten minutes at the outside",
    AMBIENT_MAX_MS === 600_000 &&
      compileSounds({
        pools: { ambience: ["a.ogg"] },
        ambient: { pool: "ambience" },
        triggers: [],
      }).ambient?.maxMs === AMBIENT_MAX_MS,
  );

  // The sweep is what notices a config edit, since one emits no gateway event.
  // Slower than the rejoin cooldown would leave the bot out of a channel for
  // longer than the guard that cooldown exists to enforce.
  check(
    "voice/ambient",
    "the config re-sweep runs often enough to notice an edit",
    VOICE_SWEEP_INTERVAL_MS >= REJOIN_COOLDOWN_MS && VOICE_SWEEP_INTERVAL_MS <= 300_000,
  );

  check(
    "voice/sounds",
    "unsafe clip names are refused",
    safeClipName("../../.env") === null &&
      safeClipName("/etc/passwd") === null &&
      safeClipName("C:\\windows\\x") === null &&
      safeClipName("shutup/oi.ogg") === "shutup/oi.ogg",
  );
}

/**
 * Verifies the per-server trigger log: fields survive commas, quotes and line
 * breaks, a transcript cannot run as a spreadsheet formula, and two speakers
 * writing at once still leave one header and both rows.
 */
async function checkVoiceTriggerLog(): Promise<void> {
  check("voice/triggerLog", "a plain field is written as it is", csvField("chad") === "chad");
  check(
    "voice/triggerLog",
    "a field with a comma or quote is quoted, quotes doubled",
    csvField('no, "really"') === '"no, ""really"""',
  );
  check(
    "voice/triggerLog",
    "a field with a line break is quoted",
    csvField("one\ntwo") === '"one\ntwo"',
  );
  check(
    "voice/triggerLog",
    "a leading = + - or @ is defused so a spreadsheet will not run it",
    csvField("=1+1") === "'=1+1" &&
      csvField("+64") === "'+64" &&
      csvField("-yes") === "'-yes" &&
      csvField("@here") === "'@here",
  );

  const record: TriggerRecord = {
    at: new Date("2026-09-18T09:30:00.000Z"),
    userId: "331744864385630240",
    userName: "Chad, obviously",
    heard: "Chad burped.",
    matched: ["chad", "burped"],
    pool: "burp",
    clip: "burp/burp.mp4",
    outcome: "played",
    confidence: 0.8765,
  };
  check(
    "voice/triggerLog",
    "a row follows the header's column order",
    TRIGGER_LOG_HEADER === "time,user_id,user_name,heard,matched,pool,clip,outcome,confidence" &&
      csvRow(record) ===
        '2026-09-18T09:30:00.000Z,331744864385630240,"Chad, obviously",Chad burped.,chad; burped,burp,burp/burp.mp4,played,0.88\n',
  );
  check(
    "voice/triggerLog",
    "a match with no confidence leaves the field empty",
    csvRow({ ...record, confidence: null }).endsWith(",played,\n"),
  );

  const guild = "__smoketest_triggerlog__";
  const dir = path.join(ROOT, "data", guild);
  rmSync(dir, { recursive: true, force: true });
  try {
    await Promise.all([
      recordTrigger(guild, record),
      recordTrigger(guild, { ...record, outcome: "pool-cooldown" }),
    ]);
    const lines = readFileSync(path.join(dir, TRIGGER_LOG_FILE), "utf-8").split("\n");
    check(
      "voice/triggerLog",
      "two rows written at once share one header, BOM first for Excel",
      lines[0] === `\uFEFF${TRIGGER_LOG_HEADER}` &&
        lines.filter((l) => l.includes(TRIGGER_LOG_HEADER)).length === 1 &&
        lines[1]?.endsWith(",played,0.88") === true &&
        lines[2]?.endsWith(",pool-cooldown,0.88") === true,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // A log written before the confidence column: its header is brought up to
  // date in place and its rows are kept.
  const older = "__smoketest_triggerlog_old__";
  const olderDir = path.join(ROOT, "data", older);
  rmSync(olderDir, { recursive: true, force: true });
  try {
    mkdirSync(olderDir, { recursive: true });
    const oldRow = "2026-09-01T00:00:00.000Z,1,Blake,China.,china,asian,asian/sting.wav,played";
    writeFileSync(
      path.join(olderDir, TRIGGER_LOG_FILE),
      "\uFEFFtime,user_id,user_name,heard,matched,pool,clip,outcome\n" + oldRow + "\n",
    );
    await recordTrigger(older, record);
    const lines = readFileSync(path.join(olderDir, TRIGGER_LOG_FILE), "utf-8").split("\n");
    check(
      "voice/triggerLog",
      "an older log gets the new header, its rows kept and the new one appended",
      lines[0] === `\uFEFF${TRIGGER_LOG_HEADER}` &&
        lines[1] === oldRow &&
        lines[2]?.endsWith(",played,0.88") === true,
    );
  } finally {
    rmSync(olderDir, { recursive: true, force: true });
  }

  const heard = [
    { word: "China,", confidence: 0.41 },
    { word: "much", confidence: 0.9 },
    { word: "China.", confidence: 0.83 },
    { word: "shut", confidence: 0.7 },
    { word: "up", confidence: 0.95 },
  ];
  check(
    "voice/triggerLog",
    "a word heard twice counts at its surest, punctuation ignored",
    matchConfidence(["china"], heard) === 0.83,
  );
  check(
    "voice/triggerLog",
    "a phrase or several words take the least sure part",
    matchConfidence(["shut up"], heard) === 0.7 &&
      matchConfidence(["china", "shut up"], heard) === 0.7,
  );
  check(
    "voice/triggerLog",
    "a match none of whose words were heard has no confidence",
    matchConfidence(["chad"], heard) === null && matchConfidence(["china"], []) === null,
  );

  // "China" written for "Shayna" came in at 0.26 to 0.45 in live calls, and
  // said outright at 0.92 and above, which is the gap a floor sits in.
  const floored = compileSounds({
    triggers: [
      { words: ["china"], sounds: ["sting.ogg"], minConfidence: 0.6 },
      { words: ["water"], sounds: ["gulp.ogg"] },
      { words: ["chad"], sounds: ["woody.ogg"], minConfidence: 50 },
    ],
  });
  const weigh = (
    text: string,
    words: { word: string; confidence: number }[],
  ): ReturnType<typeof weighMatches> => weighMatches(text, matchTriggers(text, floored), words);
  const misheard = weigh("China!", [{ word: "China!", confidence: 0.29 }]);
  const said = weigh("China.", [{ word: "China.", confidence: 0.96 }]);
  check(
    "voice/session",
    "a trigger heard less surely than its minConfidence is held back, a sure one is not",
    misheard.sure.length === 0 &&
      misheard.unsure[0]?.confidence === 0.29 &&
      said.sure.length === 1 &&
      said.unsure.length === 0,
  );
  const mixed = weigh("China water", [
    { word: "China", confidence: 0.3 },
    { word: "water", confidence: 0.25 },
  ]);
  check(
    "voice/session",
    "a floor holds back only its own trigger; one without a floor plays above the server's",
    mixed.sure.length === 1 &&
      mixed.sure[0]?.matched[0] === "water" &&
      mixed.unsure[0]?.matched[0] === "china",
  );
  // "They just don't drink back." came in at 0.16, and nobody had said it.
  const misheardDrink = weigh("water back", [{ word: "water", confidence: 0.16 }]);
  check(
    "voice/session",
    "a trigger without a floor is held back under the server's",
    misheardDrink.sure.length === 0 && misheardDrink.unsure[0]?.confidence === 0.16,
  );
  check(
    "voice/session",
    "a match with no confidence to go on passes its floor",
    weigh("China.", []).sure.length === 1,
  );
  check(
    "voice/sounds",
    "a trigger's minConfidence outside 0 to 1 falls back to the server's",
    floored.triggers[2]?.minConfidence === DEFAULT_MIN_CONFIDENCE &&
      floored.triggers[1]?.minConfidence === DEFAULT_MIN_CONFIDENCE &&
      floored.triggers[0]?.minConfidence === 0.6,
  );
  check(
    "voice/sounds",
    "swears and slurs count from their own lower floor by default",
    floored.countFloor === DEFAULT_COUNT_CONFIDENCE &&
      DEFAULT_COUNT_CONFIDENCE < DEFAULT_MIN_CONFIDENCE,
  );
  const strict = compileSounds({
    minConfidence: 0.3,
    countMinConfidence: 0.15,
    triggers: [
      { words: ["china"], sounds: ["sting.ogg"], minConfidence: 0.05 },
      { words: ["water"], sounds: ["gulp.ogg"] },
    ],
  });
  check(
    "voice/sounds",
    "the server's floors cover triggers without their own, and counting, separately",
    strict.triggers[1]?.minConfidence === 0.3 &&
      strict.triggers[0]?.minConfidence === 0.05 &&
      strict.countFloor === 0.15,
  );
  const typo = compileSounds({
    minConfidence: 5,
    countMinConfidence: -1,
    triggers: [{ words: ["water"], sounds: ["gulp.ogg"] }],
  });
  check(
    "voice/sounds",
    "a server floor outside 0 to 1 is dropped for the default",
    typo.triggers[0]?.minConfidence === DEFAULT_MIN_CONFIDENCE &&
      typo.countFloor === DEFAULT_COUNT_CONFIDENCE,
  );
}

/**
 * Verifies swears and slurs said in a call score on the same trackers as typed
 * ones: match positions, the stitch across overlapping chunks that keeps a
 * word on a cut from counting twice, and the stores it all lands in.
 */
function checkVoiceSpokenWords(): void {
  writeSmokeWords();
  const swears = loadWords(SMOKE_GUILD).tracks.swears;

  const found = findMatches("oh fuck this, what a shitshow", swears);
  check(
    "voice/spoken",
    "matches carry the words ahead of and after them",
    found.length === 2 &&
      found[0]?.word === "fuck" &&
      found[0].before === 1 &&
      found[0].after === 4 &&
      found[1]?.word === "shitshow" &&
      found[1].before === 5 &&
      found[1].after === 0,
  );
  const phrase = findMatches("i cant be arsed today", {
    phrases: ["cant be arsed"],
    patterns: [],
    category: new Map(),
  });
  check(
    "voice/spoken",
    "a phrase is placed from its first word and its last",
    phrase[0]?.before === 1 && phrase[0].after === 1,
  );

  const slurs = loadWords(SMOKE_GUILD).tracks.slurs;
  const stretched = findMatches("you absolute duuucks", slurs);
  check(
    "voice/spoken",
    "a fuzzy match keeps the text it matched as well as the listed word",
    stretched[0]?.word === "duck" && stretched[0].text === "duuucks",
  );
  const weighed = weighFound(
    findMatches("fuck this shitshow wanker", swears),
    [
      { word: "fuck", confidence: 0.6 },
      { word: "shitshow", confidence: 0.05 },
    ],
    0.1,
  );
  check(
    "voice/spoken",
    "a match under the floor is unsure; one over it or with no confidence is sure",
    weighed.sure.map((m) => m.word).join() === "fuck,wanker" &&
      weighed.unsure.map((m) => m.word).join() === "shitshow",
  );

  const at = (word: string, before: number, after: number): FoundMatch => ({
    word,
    text: word,
    before,
    after,
  });
  const first = stitchCounts([at("fuck", 0, 6), at("wanker", 6, 0)]);
  check(
    "voice/spoken",
    "a chunk with nothing before it counts every match and passes on its closing words",
    first.counts.get("fuck") === 1 &&
      first.counts.get("wanker") === 1 &&
      first.tail.get("wanker") === 1 &&
      !first.tail.has("fuck"),
  );
  const seam = new Map([["fuck", 1]]);
  check(
    "voice/spoken",
    "a word heard on both sides of a cut counts once",
    stitchCounts([at("fuck", 0, 5)], seam).counts.size === 0,
  );
  check(
    "voice/spoken",
    "the seam claims one sighting per word the chunk before closed on",
    stitchCounts([at("fuck", 0, 5), at("fuck", 1, 4)], seam).counts.get("fuck") === 1,
  );
  check(
    "voice/spoken",
    "the same word past the opening words is said again and counts",
    stitchCounts([at("fuck", SEAM_WORDS, 1)], seam).counts.get("fuck") === 1,
  );
  check(
    "voice/spoken",
    "an opening word the chunk before did not close on counts",
    stitchCounts([at("wanker", 0, 5)], seam).counts.get("wanker") === 1,
  );

  try {
    const run = startRun();
    const speaker = { userId: "v1", userName: "Speaker" };
    const swearsSaid = (): number => getUserTotal(SMOKE_GUILD, SWEARS.storeFile, "v1");
    const slursSaid = (): number => getUserTotal(SMOKE_GUILD, SLURS.storeFile, "v1");
    const heard = (
      text: string,
      words: HeardWord[] = [],
    ): { text: string; words: HeardWord[] } => ({
      text,
      words,
    });
    const floor = DEFAULT_COUNT_CONFIDENCE;
    scoreSpoken(
      SMOKE_GUILD,
      speaker,
      heard("what a load of rubbish oh fuck"),
      { run, index: 0 },
      floor,
    );
    check("voice/spoken", "a swear said in a call scores on the swear tracker", swearsSaid() === 1);
    scoreSpoken(SMOKE_GUILD, speaker, heard("fuck me that was close"), { run, index: 1 }, floor);
    check(
      "voice/spoken",
      "the next chunk's copy of a word on the cut is not scored again",
      swearsSaid() === 1,
    );
    scoreSpoken(SMOKE_GUILD, speaker, heard("fuck off honestly"), { run, index: 3 }, floor);
    check(
      "voice/spoken",
      "a chunk after one that went missing scores its opening words",
      swearsSaid() === 2,
    );
    scoreSpoken(SMOKE_GUILD, speaker, heard("you absolute duck"), { run, index: 4 }, floor);
    check(
      "voice/spoken",
      "a slur said in a call scores on the slur tracker",
      slursSaid() === 1 && swearsSaid() === 2,
    );
    const unsure = heard("what a goose", [{ word: "goose", confidence: 0.05 }]);
    scoreSpoken(SMOKE_GUILD, speaker, unsure, { run, index: 5 }, floor);
    check("voice/spoken", "a slur heard under the floor is not counted", slursSaid() === 1);
    const sure = heard("goose honestly", [{ word: "goose", confidence: 0.4 }]);
    scoreSpoken(SMOKE_GUILD, speaker, sure, { run, index: 6 }, floor);
    check(
      "voice/spoken",
      "a surer hearing after an unsure one on the cut still counts",
      slursSaid() === 2,
    );
  } finally {
    rmSync(path.join(ROOT, "data", SMOKE_GUILD), { recursive: true, force: true });
  }
}

/**
 * Verifies the transcriber's load shedding and the worker path resolution that
 * has to work under tsx, under Node's own type stripping, and once compiled.
 */
function checkVoiceQueue(): void {
  const under = enqueueBounded([1, 2], 3, 4);
  check(
    "voice/stt",
    "a queue under the cap just appends",
    under.queue.join() === "1,2,3" && under.dropped.length === 0,
  );

  const over = enqueueBounded([1, 2, 3, 4], 5, 4);
  check(
    "voice/stt",
    "a full queue drops the oldest and keeps the newest",
    over.queue.join() === "2,3,4,5" && over.dropped.join() === "1",
  );

  check(
    "voice/stt",
    "a job past its ttl is stale",
    isStale(1000, 1000 + STT_JOB_TTL_MS, STT_JOB_TTL_MS) &&
      !isStale(1000, 1000 + STT_JOB_TTL_MS - 1, STT_JOB_TTL_MS),
  );

  check(
    "voice/stt",
    "no cpu limit keeps onnxruntime's thread default",
    sttThreads(null, 12) === undefined &&
      sttThreads("", 12) === undefined &&
      sttThreads("max 100000\n", 12) === undefined,
  );
  check(
    "voice/stt",
    "a cpu limit leaves one cpu of it to the rest of the bot",
    sttThreads("400000 100000\n", 12) === 3 && sttThreads("250000 100000", 12) === 1,
  );
  check(
    "voice/stt",
    "a limit of one cpu or less still gets a thread",
    sttThreads("100000 100000", 12) === 1 && sttThreads("50000 100000", 12) === 1,
  );
  check(
    "voice/stt",
    "a limit as big as the machine is no limit",
    sttThreads("1200000 100000", 12) === undefined,
  );

  // Built from real paths: a file:// URL without a drive letter is not absolute
  // on Windows and fileURLToPath rejects it.
  const fromTs = resolveWorkerPath(pathToFileURL(path.join(ROOT, "src", "voice", "stt.ts")).href);
  const fromJs = resolveWorkerPath(pathToFileURL(path.join(ROOT, "build", "voice", "stt.js")).href);
  check(
    "voice/stt",
    "the worker resolves beside its caller with a matching extension",
    fromTs.endsWith(path.join("src", "voice", "sttWorker.ts")) &&
      fromJs.endsWith(path.join("build", "voice", "sttWorker.js")),
  );
}

/**
 * Builds a stand-in client for {@link waitForVoiceLeave}: an emitter with a
 * guild cache in which the bot sits in a channel in each guild given.
 * @param guildIds - Guilds the bot starts out in voice in.
 * @returns The fake client, and a way to have Discord report it left one.
 */
function fakeVoiceClient(guildIds: string[]): { client: Client; leave: (guildId: string) => void } {
  const emitter = new EventEmitter();
  const me = new Map(
    guildIds.map((id) => [id, { id: "bot", voice: { channelId: "vc" as string | null } }]),
  );
  const cache = new Map(guildIds.map((id) => [id, { members: { me: me.get(id) } }]));
  const client = Object.assign(emitter, { user: { id: "bot" }, guilds: { cache } });
  const leave = (guildId: string): void => {
    const self = me.get(guildId)!;
    self.voice.channelId = null;
    emitter.emit("voiceStateUpdate", {}, { id: "bot", guild: { id: guildId } });
  };
  return { client: client as unknown as Client, leave };
}

/**
 * Shutdown has to wait for Discord to confirm the bot left voice, since the
 * leave is queued on the gateway and exiting at once drops it unsent.
 */
async function checkVoiceLeave(): Promise<void> {
  check(
    "voice/leave",
    "nothing to wait for resolves at once",
    (await waitForVoiceLeave(fakeVoiceClient([]).client, [], 50)).length === 0,
  );

  const confirmed = fakeVoiceClient(["g1", "g2"]);
  const waiting = waitForVoiceLeave(confirmed.client, ["g1", "g2"], 1_000);
  confirmed.leave("g1");
  confirmed.leave("g2");
  const startedAt = Date.now();
  const stuck = await waiting;
  check(
    "voice/leave",
    "resolves once Discord confirms every leave, before the timeout",
    stuck.length === 0 && Date.now() - startedAt < 500,
  );

  const silent = fakeVoiceClient(["g1", "g2"]);
  const partial = waitForVoiceLeave(silent.client, ["g1", "g2"], 50);
  silent.leave("g1");
  const unconfirmed = await partial;
  check(
    "voice/leave",
    "gives up after the timeout, naming the guilds still in voice",
    unconfirmed.length === 1 && unconfirmed[0] === "g2",
  );

  const already = fakeVoiceClient(["g1"]);
  already.leave("g1");
  check(
    "voice/leave",
    "a guild already out of voice is not waited on",
    (await waitForVoiceLeave(already.client, ["g1"], 1_000)).length === 0,
  );
  check(
    "voice/leave",
    "listeners are removed once it settles",
    (already.client as unknown as EventEmitter).listenerCount("voiceStateUpdate") === 0 &&
      (silent.client as unknown as EventEmitter).listenerCount("voiceStateUpdate") === 0,
  );
}

/**
 * Verifies the auto-join guards and the playback arbitration. All the cost
 * control lives in pickChannel, so this is where it gets pinned down.
 */
function checkVoiceJoinRules(): void {
  const base = {
    humans: 3,
    isAfk: false,
    isStage: false,
    isFull: false,
    canConnect: true,
    canSpeak: true,
  };
  const ok = { ...base, channelId: "100" };

  check("voice/join", "a populated channel is joined", pickChannel([ok], 1, null) === "100");
  check(
    "voice/join",
    "an empty channel is not joined",
    pickChannel([{ ...ok, humans: 0 }], 1, null) === null,
  );
  check(
    "voice/join",
    "the afk channel is skipped",
    pickChannel([{ ...ok, isAfk: true }], 1, null) === null,
  );
  check(
    "voice/join",
    "a stage channel is skipped",
    pickChannel([{ ...ok, isStage: true }], 1, null) === null,
  );
  check(
    "voice/join",
    "missing Connect or Speak skips the channel",
    pickChannel([{ ...ok, canConnect: false }], 1, null) === null &&
      pickChannel([{ ...ok, canSpeak: false }], 1, null) === null,
  );
  check(
    "voice/join",
    "a full channel is skipped unless already in it",
    pickChannel([{ ...ok, isFull: true }], 1, null) === null &&
      pickChannel([{ ...ok, isFull: true }], 1, "100") === "100",
  );
  check(
    "voice/join",
    "minMembers is respected",
    pickChannel([{ ...ok, humans: 2 }], 3, null) === null &&
      pickChannel([{ ...ok, humans: 3 }], 3, null) === "100",
  );
  // Following the crowd would make the bot hop as people move around.
  check(
    "voice/join",
    "the current channel wins over a busier one",
    pickChannel([ok, { ...base, channelId: "200", humans: 9 }], 1, "100") === "100",
  );
  check(
    "voice/join",
    "the busiest channel wins when starting fresh",
    pickChannel([ok, { ...base, channelId: "200", humans: 9 }], 1, null) === "200",
  );
  check(
    "voice/join",
    "leaving is chosen when nothing qualifies",
    pickChannel([{ ...ok, humans: 0 }], 1, "100") === null,
  );

  // /join asks from a channel, and the answer has to be that channel: picking
  // the busiest one instead puts the bot everywhere except where it was asked.
  const busier = { ...base, channelId: "200", humans: 9 };
  check(
    "voice/join",
    "the caller's channel wins over a busier one",
    pickChannel([ok, busier], 1, null, "100") === "100",
  );
  check(
    "voice/join",
    "the caller's channel pulls the bot out of another call",
    pickChannel([ok, busier], 1, "200", "100") === "100",
  );
  // Being asked is the signal minMembers stands in for, so it gives way.
  check(
    "voice/join",
    "the caller's channel beats minMembers",
    pickChannel([{ ...ok, humans: 1 }], 5, null, "100") === "100",
  );
  check(
    "voice/join",
    "a caller's channel the bot cannot use falls back to the busiest",
    pickChannel([{ ...ok, canConnect: false }, busier], 1, null, "100") === "200" &&
      pickChannel([{ ...ok, isAfk: true }, busier], 1, null, "100") === "200",
  );
  // The caller can leave between running the command and this deciding.
  check(
    "voice/join",
    "a caller's channel that emptied is not joined",
    pickChannel([{ ...ok, humans: 0 }], 1, null, "100") === null,
  );
  check(
    "voice/join",
    "a request changes nothing when the caller is in no channel",
    pickChannel([ok, busier], 1, null, null) === "200",
  );

  // Being in the call is what earns the right to end it; without this anyone
  // in the server can boot the bot out of a call they are not part of.
  check("voice/kick", "someone in the call may kick", mayKick("100", "100", false));
  check("voice/kick", "someone in another call may not", !mayKick("200", "100", false));
  check("voice/kick", "someone in no call at all may not", !mayKick(null, "100", false));
  check(
    "voice/kick",
    "an admin may kick without joining the call",
    mayKick(null, "100", true) && mayKick("200", "100", true),
  );

  // The same bar for bringing the bot in, or someone outside every call can
  // undo a kick the people in one just won.
  check("voice/join", "someone in a call may summon", mayJoin("100", false));
  check("voice/join", "someone in no call at all may not", !mayJoin(null, false));
  check("voice/join", "an admin may summon without joining a call", mayJoin(null, true));

  // A deploy that quietly kept the previous image logs identically to one that
  // took the new one, so the boot line is the only thing that tells them apart.
  const tree: Record<string, string> = {
    "/app/package.json": '{"name":"reactionbot","version":"9.9.9"}',
    "/app/broken/package.json": "{not json",
  };
  // path.join hands back backslashes on Windows, so the lookup is normalised
  // rather than the fixture being written twice.
  const slash = (p: string): string => p.split(path.sep).join("/");
  const has = (p: string): boolean => slash(p) in tree;
  const read = (p: string): string => tree[slash(p)] ?? "";
  check(
    "boot",
    "the version is read from package.json",
    findVersion("/app", has, read) === "9.9.9",
  );
  // src/utils in development, build/utils in the image: a fixed relative path
  // would be right for one layout and wrong for the other.
  check(
    "boot",
    "package.json is found from a nested folder",
    findVersion("/app/build/utils", has, read) === "9.9.9",
  );
  check(
    "boot",
    "an unparseable package.json does not stop the boot",
    findVersion("/app/broken", has, read) === "9.9.9",
  );
  check(
    "boot",
    "no package.json anywhere reads as unknown",
    findVersion("/elsewhere", has, read) === undefined,
  );
  check(
    "boot",
    "a commit is shortened the way git shows one",
    shortCommit("a7d981dcafefeedfacefeedfacefeedfacefeed1") === "a7d981d" &&
      shortCommit("  a7d981d  ") === "a7d981d",
  );
  // Unset outside a built image, and an empty build arg reaches the process as
  // an empty string rather than as absent.
  check(
    "boot",
    "a missing or junk commit reads as nothing",
    shortCommit(undefined) === undefined &&
      shortCommit("") === undefined &&
      shortCommit("not-a-sha") === undefined,
  );

  // Asking the bot to come or go is ordinary, and stays ordinary. The coin is
  // only for a server using the pair to tug the bot back and forth.
  // One run per millisecond, which is as contested as a call gets.
  const spam = Array.from({ length: CONTEST_THRESHOLD }, (_, i) => i);
  const settled = spam[spam.length - 1]! + CONTEST_COOLDOWN_MS;

  check(
    "voice/contest",
    "the first run just does as it is told",
    contestVerdict([], 0, 0.99) === "allowed",
  );
  check(
    "voice/contest",
    "a run short of the threshold is still not a contest",
    contestVerdict(spam.slice(1), settled, 0.99) === "allowed",
  );
  check(
    "voice/contest",
    "the coin takes over once the threshold is passed",
    contestVerdict(spam, settled, 0) === "won" && contestVerdict(spam, settled, 0.99) === "lost",
  );
  check(
    "voice/contest",
    "the coin is even",
    contestVerdict(spam, settled, 0.49) === "won" && contestVerdict(spam, settled, 0.5) === "lost",
  );
  // The wait is what stops the coin being tossed until it agrees with you.
  check(
    "voice/contest",
    "a contested call waits between tosses, however the roll falls",
    contestVerdict(spam, spam[spam.length - 1]! + 1, 0) === "cooldown" &&
      contestVerdict(spam, spam[spam.length - 1]! + 1, 0.99) === "cooldown",
  );
  check(
    "voice/contest",
    "an admin skips the toss",
    contestVerdict(spam, settled, 0.99, true) === "allowed",
  );
  // The wait is what shows an admin the call is being fought over, and the
  // skip button on it is how they choose to override that.
  check(
    "voice/contest",
    "an admin still hits the wait",
    contestVerdict(spam, spam[spam.length - 1]! + 1, 0.99, true) === "cooldown",
  );
  // Otherwise a quiet server would stay contested for good over a spat weeks ago.
  check(
    "voice/contest",
    "runs that have aged out stop counting",
    contestVerdict(spam, CONTEST_WINDOW_MS + spam.length, 0.99) === "allowed",
  );
  // The pairing the whole thing rests on. Let the wait outlive the window and
  // the runs that made a call contested age out while people sit through it,
  // so every attempt comes back "allowed" and the coin is never tossed - a
  // dead feature that nothing else here would notice.
  check(
    "voice/contest",
    "the window outlives the wait, so a contest survives its own cooldown",
    CONTEST_WINDOW_MS > CONTEST_COOLDOWN_MS &&
      contestVerdict(spam, spam[spam.length - 1]! + CONTEST_COOLDOWN_MS, 0) === "won",
  );

  const entrances = {
    channelId: "900",
    list: [
      { users: ["331744864385630240"], message: "https://example.invalid/woody" },
      { users: ["1", "2"], message: "shared" },
      { users: ["3"], message: "   ", file: "  " },
      { users: ["4"], file: "woody.mp4" },
      { users: ["5"], message: "look who it is", file: "woody.mp4" },
      { users: ["6"], pool: "woody" },
      { users: ["7"], pool: "  " },
    ],
  };
  check(
    "voice/entrance",
    "a configured user gets their entrance",
    entranceFor(entrances, "331744864385630240")?.message === "https://example.invalid/woody",
  );
  check(
    "voice/entrance",
    "everyone listed on one entry shares the message",
    entranceFor(entrances, "1")?.message === "shared" &&
      entranceFor(entrances, "2")?.message === "shared",
  );
  check("voice/entrance", "anyone else gets nothing", entranceFor(entrances, "999") === null);
  check("voice/entrance", "an empty config is no entrance", entranceFor({}, "1") === null);

  // A file is what makes an entrance outlive a link. Discord CDN URLs are
  // signed and die after 24 hours, so the video has to be the bot's own copy.
  const fileOnly = entranceFor(entrances, "4");
  check(
    "voice/entrance",
    "an entrance can be a file with no text",
    fileOnly?.file === "woody.mp4" && fileOnly.message === undefined,
  );
  const both = entranceFor(entrances, "5");
  check(
    "voice/entrance",
    "an entrance can carry text and a file together",
    both?.file === "woody.mp4" && both.message === "look who it is",
  );
  // So an entrance can be switched off without losing who it was for.
  check(
    "voice/entrance",
    "blanking both text and file is no entrance",
    entranceFor(entrances, "3") === null,
  );

  // The clip half. It hangs off the join rather than the first word, because a
  // sound played a minute after someone walked in is not an entrance.
  const soundOnly = entranceFor(entrances, "6");
  check(
    "voice/entrance",
    "an entrance can be a clip pool with nothing else",
    soundOnly?.pool === "woody" && soundOnly.message === undefined && soundOnly.file === undefined,
  );
  check("voice/entrance", "a blank pool is no entrance", entranceFor(entrances, "7") === null);

  // The name reaches the filesystem straight from a hand-edited config.
  check(
    "voice/entrance",
    "an entrance file cannot escape its folder",
    resolveEntranceFile("g", "../../secrets.env") === null &&
      resolveEntranceFile("g", "/etc/passwd") === null,
  );
  check(
    "voice/entrance",
    "a file that is not on disk resolves to nothing",
    resolveEntranceFile("g", "definitely-not-here.mp4") === null,
  );

  // The day has to come off the local clock. toISOString would roll the day
  // over at UTC midnight, handing a server in another timezone its fresh
  // entrance somewhere in the middle of the evening.
  check(
    "voice/entrance",
    "the day is the local calendar day, zero-padded",
    localDay(new Date(2026, 0, 5, 23, 59)) === "2026-01-05" &&
      localDay(new Date(2026, 11, 31, 0, 1)) === "2026-12-31",
  );
  check(
    "voice/entrance",
    "late evening and the next morning are different days",
    localDay(new Date(2026, 5, 1, 23, 30)) !== localDay(new Date(2026, 5, 2, 0, 30)),
  );

  check(
    "voice/play",
    "a clip is refused while one is playing",
    clipVerdict(true, 99_999, 99_999, 30_000, 5_000) === "playing",
  );
  check(
    "voice/play",
    "a clip is refused inside its own pool gap",
    clipVerdict(false, 1_000, 99_999, 30_000, 5_000) === "pool-cooldown",
  );
  check(
    "voice/play",
    "a clip is refused inside the guild floor",
    clipVerdict(false, 99_999, 1_000, 30_000, 5_000) === "guild-floor",
  );
  check(
    "voice/play",
    "a clip plays once both gaps have elapsed",
    clipVerdict(false, 99_999, 99_999, 30_000, 5_000) === "play",
  );
  // The whole point of the pool gap. A sound that has not played is not held
  // back by one that just did, once the floor between any two clips is clear.
  check(
    "voice/play",
    "an untouched pool plays while another is still cooling down",
    clipVerdict(false, 99_999, 6_000, 30_000, 5_000) === "play",
  );
  // The verdict is what a refusal gets logged as, so the reasons have to stay
  // in this order: blaming a gap that had already elapsed would send someone
  // reading the log after the wrong setting.
  check(
    "voice/play",
    "a busy player is blamed ahead of any elapsed gap",
    clipVerdict(true, 1_000, 1_000, 30_000, 5_000) === "playing",
  );
  // The clip's own length is the point of the change: a 45 second clip on a 30
  // second gap used to be replayable the moment it stopped.
  check(
    "voice/play",
    "a clip's length is added to the gap that follows it",
    poolCooldownMs(30_000, 45_000) === 75_000 && poolCooldownMs(30_000, 2_000) === 32_000,
  );
  check(
    "voice/play",
    "the pool gap never falls under the floor",
    poolCooldownMs(0, 0) === POOL_CLIP_COOLDOWN_MS &&
      poolCooldownMs(5_000, 1_000) === POOL_CLIP_COOLDOWN_MS,
  );
  // A clip whose length could not be read falls back to the flat gap rather
  // than to nothing.
  check(
    "voice/play",
    "an unmeasured clip takes the configured gap",
    poolCooldownMs(60_000, 0) === 60_000,
  );

  // The gap follows the clips, not the trigger: two triggers on one folder are
  // one sound to whoever is listening, and a different folder is not.
  check(
    "voice/play",
    "triggers sharing a pool share a cooldown key",
    poolKey({ kind: "folder", name: "water" }) === poolKey({ kind: "folder", name: "water" }) &&
      poolKey({ kind: "folder", name: "water" }) !== poolKey({ kind: "folder", name: "kirk" }) &&
      poolKey({ kind: "list", files: ["a.ogg"] }) !== poolKey({ kind: "folder", name: "a.ogg" }),
  );

  // An Ogg Vorbis file handed to StreamType.OggOpus plays silence rather than
  // failing, so neither the extension nor the container alone can be trusted.
  const EBML = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
  check(
    "voice/play",
    "Opus is recognised inside Ogg and WebM",
    detectOpusContainer(Buffer.from("OggS  OpusHead....")) === "ogg/opus" &&
      detectOpusContainer(Buffer.concat([EBML, Buffer.from("....A_OPUS....")])) === "webm/opus",
  );
  check(
    "voice/play",
    "another codec in the same container is not mistaken for Opus",
    detectOpusContainer(Buffer.from("OggS  vorbis....")) === null &&
      detectOpusContainer(Buffer.concat([EBML, Buffer.from("....A_VORBIS....")])) === null,
  );
  // The codec marker alone is not enough: without the container magic, any file
  // that happened to contain the string would be played untranscoded.
  check(
    "voice/play",
    "the codec marker is only trusted behind the container magic",
    detectOpusContainer(Buffer.from("ID3 OpusHead A_OPUS")) === null,
  );
  /**
   * Builds a bare Ogg page header carrying a granule position, which is all
   * the duration read looks at.
   * @param granules - Samples decoded by the end of the page, counted at 48kHz.
   * @returns A page header, granule position filled in.
   */
  const oggPage = (granules: number): Buffer => {
    const page = Buffer.alloc(27);
    page.write("OggS", 0, "latin1");
    page.writeUInt32LE(granules % 2 ** 32, 6);
    page.writeUInt32LE(Math.floor(granules / 2 ** 32), 10);
    return page;
  };

  check(
    "voice/play",
    "a clip's length comes off its last granule position",
    oggDurationMs(oggPage(48_000 * 45)) === 45_000,
  );
  // Only the final page holds the running total, so a scan that stopped at the
  // first one would time every clip at its opening packet.
  check(
    "voice/play",
    "the last page wins, not the first",
    oggDurationMs(Buffer.concat([oggPage(48_000), oggPage(96_000)])) === 2_000,
  );
  // A page that finished no packet carries -1 rather than a total.
  const noPacket = Buffer.concat([oggPage(48_000), oggPage(0)]);
  noPacket.fill(0xff, noPacket.length - 27 + 6, noPacket.length - 27 + 14);
  check(
    "voice/play",
    "a page with no finished packet is skipped",
    oggDurationMs(noPacket) === 1000,
  );
  check(
    "voice/play",
    "a file with no readable page is left unmeasured",
    oggDurationMs(Buffer.from("not an ogg at all, not even close")) === null,
  );

  const args = ffmpegArgs("in.mp3", "out.ogg", TRIGGER_LUFS).join(" ");
  check(
    "voice/play",
    "ffmpeg converts to 48kHz stereo opus",
    args.includes("-ar 48000") && args.includes("-ac 2") && args.includes("libopus"),
  );
  // The output goes to a .tmp path, and ffmpeg refuses a job whose extension it
  // does not recognise unless the muxer is named.
  check("voice/play", "the ogg muxer is named rather than inferred", args.includes("-f ogg"));
  // Clips arrive mastered near full scale, so the ceiling matters as much as
  // the target: normalising up to 0 dBTP distorts once Opus rounds it.
  check(
    "voice/play",
    "loudness is normalised to the target with peak headroom",
    args.includes(`loudnorm=I=${TRIGGER_LUFS}`) && args.includes("TP=-1.5"),
  );
  // Nobody asked for an ambient sound, so it has to sit under the talking.
  check(
    "voice/play",
    "ambient clips are normalised quieter than triggers",
    AMBIENT_LUFS < TRIGGER_LUFS,
  );
  check(
    "voice/play",
    "the conversion cache key follows the source file's mtime",
    cachedOggPath("/a/b.mp3", 1, 10, TRIGGER_LUFS) ===
      cachedOggPath("/a/b.mp3", 1, 10, TRIGGER_LUFS) &&
      cachedOggPath("/a/b.mp3", 2, 10, TRIGGER_LUFS) !==
        cachedOggPath("/a/b.mp3", 1, 10, TRIGGER_LUFS),
  );
  // Without this a target change would leave every clip already converted
  // playing at the old level for good, which looks like the change not working.
  check(
    "voice/play",
    "the cache key follows the loudness target too",
    cachedOggPath("/a/b.mp3", 1, 10, AMBIENT_LUFS) !==
      cachedOggPath("/a/b.mp3", 1, 10, TRIGGER_LUFS),
  );
}

/**
 * Prints a results table grouped by check, with a coloured status icon.
 */
function printTable(): void {
  const col = Math.max(...results.map((r) => r.group.length), 5) + 2;
  const header = `  Status  ${"Group".padEnd(col)}Check`;
  console.log(`\n${header}`);
  console.log("  " + "─".repeat(header.length));
  for (const r of results) {
    const icon = r.status === "pass" ? `${GREEN}✓${RESET}` : `${RED}✗${RESET}`;
    console.log(`    ${icon}     ${r.group.padEnd(col)}${r.name}`);
  }
  console.log("  " + "─".repeat(header.length));
}

/* ------------------------------------------------------------------ main */

void (async () => {
  let exitCode = 0;

  try {
    await checkCommandsLoad();
    checkCommandVisibility();
    checkEnvTiming();
    checkPrettyLog();
    await checkInteractionResponses();
    await checkDeleteSurvivesRefusedNotice();
    checkLinkTransforms();
    await checkInstagramFrontends();
    await checkFacebed();
    await checkInstagramCaptions();
    checkRepostContent();
    checkFixLinks();
    await checkRepostOrdering();
    await checkRepostDeleteFailure();
    await checkRepostRemovesTogether();
    await checkRepostFailureReporting();
    checkEditFreshness();
    await checkPromptCleanup();
    await checkLateClick();
    await checkPromptSourceGone();
    await checkStrangerClick();
    await checkHeldPrompt();
    await checkPromptShutdown();
    checkMediaChannelPermissions();
    checkGuildSeeding();
    checkRepostStore();
    checkDeletionLogPruning();
    checkRetention();
    checkReactions();
    checkGrace();
    checkMemberPrefs();
    checkSwears();
    checkTrackers();
    checkWordsCache();
    checkSlurResponses();
    checkMentions();
    checkDefinitions();
    await checkGalleries();
    checkGifs();
    checkGifListLength();
    checkVoiceAudio();
    checkVoiceSounds();
    await checkVoiceTriggerLog();
    checkVoiceSpokenWords();
    checkVoiceQueue();
    checkVoiceJoinRules();
    await checkVoiceLeave();

    printTable();

    const failed = results.filter((r) => r.status === "fail");
    if (failed.length === 0) {
      console.log(`\n  ${GREEN}✓ all ${results.length} checks passed${RESET}\n`);
    } else {
      console.log(`\n  ${RED}✗ ${failed.length} of ${results.length} checks failed${RESET}\n`);
      exitCode = 1;
    }
  } catch (err) {
    console.error("\nFatal error:", err);
    exitCode = 1;
  }

  process.exit(exitCode);
})();
