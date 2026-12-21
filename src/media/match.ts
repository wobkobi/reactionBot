// src/media/match.ts

// Detects supported media URLs inside message content.

import { findUrls, stripTracking } from "@/media/cleanTracking";
import { MediaMatch, ServiceKey } from "@/media/types";
import {
  BLUESKY_REGEX,
  FACEBOOK_REGEX,
  INSTAGRAM_REGEX,
  INSTAGRAM_SHARE_REGEX,
  PRE_EMBEDDED_REGEX,
  REDDIT_COMMENTS_REGEX,
  REDDIT_SHARE_REGEX,
  REDDIT_SHORT_REGEX,
  THREADS_REGEX,
  TIKTOK_FULL_REGEX,
  TIKTOK_SHORT_REGEX,
  TUMBLR_REGEX,
  TUMBLR_SUB_REGEX,
  TWITTER_X_REGEX,
} from "@/regex";
import { createLogger } from "@/utils/log";

const log = createLogger("media/match");
/**
 * Attempts to find the first supported media URL in the given content.
 * @param content - Raw message text.
 * @returns A {@link MediaMatch} describing the hit, or `null` if none.
 */
export function matchAny(content: string): MediaMatch | null {
  const tries: Array<[ServiceKey, RegExp]> = [
    ["tiktok-short", TIKTOK_SHORT_REGEX],
    ["tiktok-full", TIKTOK_FULL_REGEX],
    ["twitter", TWITTER_X_REGEX],
    ["instagram", INSTAGRAM_REGEX],
    ["instagram-share", INSTAGRAM_SHARE_REGEX],
    ["reddit-comments", REDDIT_COMMENTS_REGEX],
    ["reddit-share", REDDIT_SHARE_REGEX],
    ["reddit-short", REDDIT_SHORT_REGEX],
    ["bluesky", BLUESKY_REGEX],
    ["threads", THREADS_REGEX],
    ["tumblr-sub", TUMBLR_SUB_REGEX],
    ["tumblr", TUMBLR_REGEX],
    ["facebook", FACEBOOK_REGEX],
    // Last: links already on a fixer frontend (moved as-is, no rewrite)
    ["pre-embedded", PRE_EMBEDDED_REGEX],
  ];
  for (const [which, rx] of tries) {
    const m = rx.exec(content);
    if (m) {
      const hit = { which, regex: rx, captures: m.slice(1) };
      log.debug("matched", { which });
      return hit;
    }
  }

  // No platform/fixer hit: offer a tracking-junk clean for any other link.
  // The exact URL is carried as `literal` so rewriteContent can replace it
  // as a plain string (never a content-derived regex).
  for (const url of findUrls(content)) {
    const cleaned = stripTracking(url);
    if (cleaned && cleaned !== url) {
      log.debug("matched", { which: "tracking" });
      return { which: "tracking", regex: /$^/, captures: [cleaned], literal: url };
    }
  }

  log.debug("no match");
  return null;
}
