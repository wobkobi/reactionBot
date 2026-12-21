// src/media/types.ts

// Shared types for the media workflow.

import { Message } from "discord.js";

/** Supported media match keys (kept in sync with regex + transform). */
export type ServiceKey =
  | "tiktok-short"
  | "tiktok-full"
  | "twitter"
  | "instagram"
  | "instagram-share"
  | "reddit-comments"
  | "reddit-share"
  | "reddit-short"
  | "bluesky"
  | "threads"
  | "tumblr"
  | "tumblr-sub"
  | "facebook"
  | "pre-embedded"
  | "tracking";

/**
 * Grace period setting for auto-approval:
 * - "instant": approve immediately
 * - "disabled": no auto-approval (prompt persists)
 * - number: milliseconds before auto-approval
 */
export type GraceSetting = "instant" | "disabled" | number;

/**
 * How a member wants their own media links handled on a cross-channel move:
 * - "instant": move it straight away, no prompt
 * - "countdown": show a Cancel prompt, and move it when the time runs out
 * - "ask": show a Yes/No prompt, and leave it put on silence
 * - "never": leave it put, without prompting at all
 */
export type MemberMode = "instant" | "countdown" | "ask" | "never";

/** A member's stored choice. `seconds` applies to countdown and ask only. */
export interface MemberPref {
  mode: MemberMode;
  seconds?: number;
}

/** Guild-wide switch and bounds on what members may pick for themselves. */
export interface PersonalLimits {
  enabled: boolean;
  maxSeconds: number;
  allowNever: boolean;
}

/** Stored settings per guild. */
export interface MediaSettings {
  /** Destination channel for reposts; if absent, use source channel. */
  channelId?: string;
  /** How long the poster gets on a cross-channel move (see {@link GraceSetting}). */
  grace?: GraceSetting;
  /**
   * When set with a numeric `grace`, the prompt counts down to a move (Cancel
   * stops it) instead of asking and leaving the link put on silence.
   */
  countdown?: boolean;
  /** Bounds on member preferences; absent means the defaults in prefs.ts. */
  personal?: PersonalLimits;
}

/** Result of matching a supported link inside content. */
export interface MediaMatch {
  which: ServiceKey;
  /** The regex that matched (kept for replacement). */
  regex: RegExp;
  captures: string[];
  /**
   * Exact matched URL, set on "tracking" matches. Replaced as a literal
   * string instead of via a content-derived regex.
   */
  literal?: string;
  /**
   * Mirror host picked for this link after checking it really embeds, set on
   * "instagram" matches by the workflow. Absent means the default mirror.
   */
  frontend?: string;
}

/** Result of rewriting content containing a matched link. */
export interface RewriteResult {
  /** The transformed URL on its own. */
  newLink: string;
  /** The full message text with the original URL replaced. */
  rewrittenText: string;
}

/** Parameters that control the approval prompt at runtime. */
export interface ApprovalPlan {
  autoApprove: boolean;
  /** If set, the prompt auto-closes after this many ms. */
  timeoutMs?: number;
  /**
   * Wait as long as a no-timeout prompt can (`/setdelay ask` with no seconds, capped at
   * `INDEFINITE_PROMPT_MS`) instead of `timeoutMs`. The prompt is still deleted
   * once it ends.
   */
  persistIndefinitely: boolean;
  promptText: string;
  /** Running out of time counts as approval. Set by countdown mode. */
  approveOnTimeout: boolean;
}

/** Outcome of posting a repost + optional source-channel pointer. */
export interface RepostOutcome {
  moved?: Message<true>;
  stub?: Message<true>;
  linkUrl?: string;
  /**
   * Why nothing was posted, absent when the move went through. "blocked" means
   * the target refused the bot outright, which is the one cause an admin can
   * fix and so is worth naming to the poster; "gone" means the original was
   * deleted before the move finished, so the copy was taken down again and
   * there is no one to tell; "failed" is everything else.
   */
  failure?: "blocked" | "failed" | "gone";
}

export interface ApprovalOptions {
  /**
   * Message to show above the buttons.
   * Defaults to `"<@user>, proceed?"` where `<@user>` is the author mention.
   */
  prompt?: string;

  /**
   * Grace behaviour:
   * - `"instant"` auto-approves immediately
   * - `"disabled"` waits for an answer, up to `INDEFINITE_PROMPT_MS`
   * - `number` is a timeout in **milliseconds**
   *
   * Default: `10_000` (10s).
   */
  grace?: GraceSetting;

  /**
   * Remove the prompt message after resolve/timeout.
   * Default: `true`. `false` leaves the text up with the buttons stripped.
   */
  autoDelete?: boolean;

  /**
   * Ephemeral text answering a click, keyed by button id. Listed buttons reply
   * privately instead of editing the prompt, so the reply survives `autoDelete`.
   * Embeds are suppressed, so a bare link reply renders as plain text.
   */
  privateReplies?: Record<string, string>;

  /**
   * The message the prompt asks about. Deleting it closes the prompt as
   * interrupted, so a countdown cannot move a message its poster took back.
   */
  sourceMessageId?: string;

  /**
   * Choices that keep the prompt up as a progress note, keyed by button id:
   * the click swaps the question for this text, and the prompt stays until the
   * caller's `dismiss`. Lets the prompt leave together with the work it led to
   * instead of before it.
   */
  holdPrompt?: Record<string, string>;

  /** Progress text that holds the prompt the same way when it runs out unanswered. */
  holdOnTimeout?: string;
}
