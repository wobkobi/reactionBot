// src/media/fixLinks.ts

// Fixes every link in a piece of text at once, for the "Fix links" right-click
// command and /fix. Reuses the server workflow's matching and rewriting, but
// per link rather than first-match-only, and with no prompts or reposts.

import { findUrls, replaceUrls } from "@/media/cleanTracking";
import { facebedProblem, pickInstagramFrontend } from "@/media/embedCheck";
import { buildFacebookEmbed, fetchFacebookPreview } from "@/media/facebookPreview";
import { matchAny } from "@/media/match";
import { buildTransformedUrl, instagramPath } from "@/media/transform";
import { EmbedBuilder } from "discord.js";

/** What fixing a message's links produced. */
export interface FixedLinks {
  /** Rewritten links, deduplicated, in the order they appeared. */
  links: string[];
  /** Original link > its rewrite, for swapping them back into the text. */
  replacements: Map<string, string>;
  /** Embeds built by the bot for Facebook links Facebed cannot read. */
  embeds: EmbedBuilder[];
  /** Links that matched a platform but that no mirror could embed. */
  unembeddable: number;
}

/**
 * Whether the text holds anything {@link fixMessageLinks} could change. Cheap
 * and offline, so a caller can answer "nothing to fix" before deferring.
 * @param content - Raw message text.
 * @returns `true` when at least one link matches a platform or carries tracking.
 */
export function hasFixableLinks(content: string): boolean {
  return findUrls(content).some((url) => {
    const match = matchAny(url);
    return match !== null && buildTransformedUrl(match) !== url;
  });
}

/**
 * Rewrites every supported link in the text to its embeddable form. Instagram
 * links get the first mirror that really embeds them, and a Facebook link
 * Facebed cannot read gets an embed built from Facebook's own preview tags, as
 * in the server workflow. A link whose fixed form equals the original (already
 * on a fixer, nothing to strip) is left out.
 * @param content - Raw message text.
 * @param userId - Discord ID of the person asking, for per-user X frontends.
 * @returns The fixed links, any fallback embeds, and the count left unfixed.
 */
export async function fixMessageLinks(content: string, userId: string): Promise<FixedLinks> {
  const urls = [...new Set(findUrls(content))];
  const results = await Promise.all(
    urls.map(async (url): Promise<string | EmbedBuilder | false | null> => {
      const match = matchAny(url);
      if (!match) return null;

      if (match.which === "instagram") {
        const pick = await pickInstagramFrontend(instagramPath(match.captures));
        if (!pick) return false;
        match.frontend = pick.host;
      }

      const fixed = buildTransformedUrl(match, userId);
      if (match.which === "facebook" && (await facebedProblem(fixed))) {
        const preview = await fetchFacebookPreview(match.captures[0]);
        return preview ? buildFacebookEmbed(preview) : false;
      }
      return fixed === url ? null : fixed;
    }),
  );

  const out: FixedLinks = { links: [], replacements: new Map(), embeds: [], unembeddable: 0 };
  results.forEach((result, i) => {
    if (result === false) out.unembeddable++;
    else if (typeof result === "string") {
      out.replacements.set(urls[i], result);
      if (!out.links.includes(result)) out.links.push(result);
    } else if (result) out.embeds.push(result);
  });
  return out;
}

/**
 * The text with each fixed link swapped in at its own position. Links left
 * unfixed (unembeddable, or Facebook ones carried by an embed) stay as typed.
 * @param content - The text the links came from.
 * @param fixed - The result of {@link fixMessageLinks} on that text.
 * @returns The rewritten text.
 */
export function applyFixedLinks(content: string, fixed: FixedLinks): string {
  return replaceUrls(content, (url) => fixed.replacements.get(url) ?? null);
}
