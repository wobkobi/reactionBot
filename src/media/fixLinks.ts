// src/media/fixLinks.ts

// Fixes every link in a piece of text at once, for the "Fix" right-click
// command and /fix. Reuses the server workflow's matching and rewriting, but
// per link rather than first-match-only, and with no prompts or reposts.

import { findUrls, replaceUrls } from "@/media/cleanTracking";
import { facebedProblem, pickInstagramFrontend, resolveInstagramShare } from "@/media/embedCheck";
import { buildFacebookEmbed, fetchFacebookPreview } from "@/media/facebookPreview";
import { matchAny } from "@/media/match";
import { buildTransformedUrl, instagramPath } from "@/media/transform";
import {
  ChatInputCommandInteraction,
  EmbedBuilder,
  MessageContextMenuCommandInteraction,
  MessageFlags,
} from "discord.js";

/**
 * Embeds per reply. Discord allows 10, but also caps every embed in a message
 * at 6000 chars combined, and a Facebook preview can reach ~764 (author 8,
 * title 256, description 500), so 7 always fits.
 */
const MAX_EMBEDS = 7;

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
 * @returns The fixed links, any fallback embeds, and the count left unfixed.
 */
export async function fixMessageLinks(content: string): Promise<FixedLinks> {
  const urls = [...new Set(findUrls(content))];
  const results = await Promise.all(
    urls.map(async (url): Promise<string | EmbedBuilder | false | null> => {
      const match = matchAny(url);
      if (!match) return null;

      if (match.which === "instagram-share" && !(await resolveInstagramShare(match))) {
        return false;
      }
      if (match.which === "instagram") {
        const pick = await pickInstagramFrontend(instagramPath(match.captures));
        if (!pick) return false;
        match.frontend = pick.host;
      }

      const fixed = buildTransformedUrl(match);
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

/**
 * Finishes a deferred fix reply. When the network checks left nothing to show,
 * the public deferral is deleted and the asker alone gets a note, since a
 * deferred reply cannot be made ephemeral after the fact; the chat never sees
 * a reply that fixed nothing.
 * @param interaction - The deferred command interaction.
 * @param content - Reply text, or an empty string when nothing was fixed.
 * @param fixed - The fix result, for its fallback embeds.
 * @param emptyNote - What to tell the asker when nothing could be fixed.
 * @returns A promise that resolves once the reply is sent.
 */
export async function sendFixReply(
  interaction: ChatInputCommandInteraction | MessageContextMenuCommandInteraction,
  content: string,
  fixed: FixedLinks,
  emptyNote: string,
): Promise<void> {
  if (!content && fixed.embeds.length === 0) {
    await interaction.deleteReply();
    await interaction.followUp({ content: emptyNote, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.editReply({
    content,
    embeds: fixed.embeds.slice(0, MAX_EMBEDS),
    allowedMentions: { parse: [] },
  });
}
