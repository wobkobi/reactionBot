// src/media/approval.ts

// Button prompts with grace handling: requestChoice takes any button set and
// returns which one was clicked. Only the intended author's clicks count.

import {
  PROMPT_SHUTDOWN_REASON,
  PROMPT_SOURCE_GONE_REASON,
  trackPrompt,
  untrackPrompt,
} from "@/media/openPrompts";
import { ApprovalOptions, ApprovalPlan, GraceSetting } from "@/media/types";
import { createLogger } from "@/utils/log";
import { respond } from "@/utils/respond";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  ComponentType,
  GuildTextBasedChannel,
  MessageFlags,
  User,
} from "discord.js";

const log = createLogger("media/approval");

/**
 * How long a `"disabled"` (no-timeout) prompt actually stays live. Each one
 * holds a collector and an unresolved promise for its whole life, so "waits
 * for an answer" cannot mean literally forever - an unanswered prompt would
 * pin both until the process restarts. It also sits in the channel all that
 * time, and only the poster can clear it. Six hours covers someone stepping
 * away and coming back; a prompt still up after that is abandoned: it is taken
 * down and the link is left alone.
 */
export const INDEFINITE_PROMPT_MS = 6 * 60 * 60_000;

/**
 * How long a prompt keeps listening after its time is up. A click made just
 * before the deadline reaches the bot a moment later, and ending on the dot
 * would read a countdown's last-second "No" as consent and move the link while
 * the poster's click spins. The buttons are taken off at the deadline so no
 * new click starts; only ones already in flight land in this window.
 */
export const LATE_CLICK_MS = 2_000;

/** {@link INDEFINITE_PROMPT_MS} as command copy reads it, so the two cannot drift. */
export const INDEFINITE_PROMPT_LABEL = `${INDEFINITE_PROMPT_MS / 3_600_000} hours`;

/** One button in a {@link requestChoice} prompt. */
export interface ChoiceButton {
  /** Custom ID, unique within this prompt; returned as the choice. */
  id: string;
  /** Text shown on the button. */
  label: string;
  /** Optional emoji shown before the label. */
  emoji?: string;
  /** Discord button styling. */
  style: ButtonStyle;
}

/** Outcome of a {@link requestChoice} prompt. */
export interface ChoiceOutcome {
  /** The clicked button's id, or null on timeout or send failure. */
  choice: string | null;
  /**
   * Whether the prompt reached the channel. False when the send failed, which
   * a countdown must not read as consent - see {@link isApproved}.
   */
  prompted: boolean;
  /**
   * Whether shutdown, or the deletion of the message it asks about, closed
   * the prompt before it was answered or ran out, which a countdown must not
   * read as consent either - see {@link isApproved}.
   */
  interrupted?: boolean;
  /**
   * Takes the prompt down. A prompt held as a progress note (see
   * `holdPrompt`) stays until this is called; for any other it is already
   * gone and this does nothing. Safe to call more than once.
   */
  dismiss: () => Promise<void>;
}

/** {@link ChoiceOutcome.dismiss} for a prompt with nothing left to take down. */
const NOTHING_TO_DISMISS = async (): Promise<void> => {};

/**
 * Reads a prompt's outcome against its plan. A countdown moves the link
 * unless it was cancelled, so it needs the prompt to have actually been seen
 * and to have run its full time - a restart cutting it short is not consent;
 * every other plan needs an explicit yes. The "copy" choice never reaches
 * here - the caller hands the link over and returns first.
 * @param plan - The plan the prompt ran under.
 * @param outcome - What {@link requestChoice} returned.
 * @returns Whether to go ahead with the move.
 */
export function isApproved(
  plan: ApprovalPlan,
  outcome: Pick<ChoiceOutcome, "choice" | "prompted" | "interrupted">,
): boolean {
  if (outcome.interrupted) return false;
  return plan.approveOnTimeout
    ? outcome.prompted && outcome.choice !== "no"
    : outcome.choice === "yes";
}

/**
 * Acknowledges a click: a private reply when the button has one to give, else
 * clears the prompt's buttons, swapping in the progress text when the choice
 * holds the prompt. A private reply is sent rather than an update - `update`
 * makes the prompt this interaction's original response, which the cleanup
 * then deletes, dropping any later `followUp` against it.
 * @param i - The click to acknowledge.
 * @param [privateReply] - Ephemeral text for this button, if it has any.
 * @param [progress] - Text replacing the question while the prompt is held.
 * @returns A promise that resolves once the response is sent or dropped.
 */
async function answerClick(
  i: ButtonInteraction,
  privateReply?: string,
  progress?: string,
): Promise<void> {
  if (privateReply === undefined) {
    await i
      .update(progress === undefined ? { components: [] } : { content: progress, components: [] })
      .catch(() => {});
    return;
  }
  // Embeds suppressed so a bare link reply stays one line, not a preview card.
  await respond(i, {
    content: privateReply,
    flags: MessageFlags.Ephemeral | MessageFlags.SuppressEmbeds,
  });
}

/**
 * Ask `author` to pick one of `buttons` in `channel`.
 * - Only `author` clicks count; anyone else is told privately it isn't theirs.
 * - `grace: "instant"` resolves to `opts.instantChoice` without showing UI.
 *   `"disabled"` waits {@link INDEFINITE_PROMPT_MS} rather than on a grace.
 * - A button in `opts.privateReplies` answers the clicker ephemerally.
 * - On end (answered or timed out): deletes the prompt unless `autoDelete`
 *   is false, in which case the buttons are stripped so it cannot be clicked
 *   later. `"disabled"` only lengthens the wait; once answered the question
 *   means nothing, so it goes like any other.
 * - A choice in `opts.holdPrompt` (or running out, with `opts.holdOnTimeout`)
 *   keeps the prompt up as a progress note until the outcome's `dismiss`.
 * @param channel - Target channel for the prompt.
 * @param author - The only user whose clicks count.
 * @param buttons - The choices to offer, in display order.
 * @param [opts] - Prompt and behaviour controls.
 * @param [opts.instantChoice] - Choice returned when `grace` is `"instant"`.
 * @returns The chosen button id.
 */
export async function requestChoice(
  channel: GuildTextBasedChannel,
  author: User,
  buttons: ChoiceButton[],
  opts: ApprovalOptions & { instantChoice?: string } = {},
): Promise<ChoiceOutcome> {
  const promptText = opts.prompt ?? `${author}, proceed?`;
  const grace: GraceSetting = opts.grace ?? 10_000; // ms default
  const autoDelete = opts.autoDelete ?? true;

  // Instant path: resolve without showing UI
  if (grace === "instant") {
    log.debug("instant choice", { channelId: channel.id, userId: author.id });
    return { choice: opts.instantChoice ?? null, prompted: false, dismiss: NOTHING_TO_DISMISS };
  }

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    buttons.map((b) => {
      const button = new ButtonBuilder().setCustomId(b.id).setLabel(b.label).setStyle(b.style);
      if (b.emoji) button.setEmoji(b.emoji);
      return button;
    }),
  );

  const msg = await channel
    .send({
      content: promptText,
      components: [row],
      allowedMentions: { parse: [] }, // avoid accidental pings
    })
    .catch(() => null);
  if (!msg) {
    log.warn("failed to send choice prompt", {
      channelId: channel.id,
      userId: author.id,
    });
    return { choice: null, prompted: false, dismiss: NOTHING_TO_DISMISS };
  }

  // Collector config
  const time =
    typeof grace === "number" && Number.isFinite(grace) && grace >= 0
      ? grace
      : grace === "disabled"
        ? INDEFINITE_PROMPT_MS
        : 10_000;

  const ids = new Set(buttons.map((b) => b.id));
  let choice: string | null = null;
  // "end" fires without waiting on "collect", so cleanup would race the click's
  // response. Park it here for "end" to await.
  let answered: Promise<void> = Promise.resolve();

  // No `max`: other people's clicks are collected too, so they can be told
  // the prompt isn't theirs instead of seeing "This interaction failed". The
  // author's click stops the collector itself.
  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: time + LATE_CLICK_MS,
    filter: (i: ButtonInteraction) => ids.has(i.customId),
  });
  // Deadline reached: stop new clicks, but leave the collector open for any
  // already sent (see LATE_CLICK_MS)
  const deadline = setTimeout(() => {
    if (choice === null) void msg.edit({ components: [] }).catch(() => {});
  }, time);

  collector.on("collect", (i: ButtonInteraction) => {
    if (i.user.id !== author.id) {
      void respond(i, { content: "This prompt isn't for you.", flags: MessageFlags.Ephemeral });
      return;
    }
    if (choice !== null) return;
    choice = i.customId;
    log.debug("choice click", { userId: i.user.id, choice: i.customId });
    answered = answerClick(i, opts.privateReplies?.[i.customId], opts.holdPrompt?.[i.customId]);
    collector.stop("answered");
  });

  // Recorded until it closes, so shutdown can close it too and a crash leaves
  // a note for the next start to take it down - see openPrompts.ts.
  let markClosed = (): void => {};
  const closed = new Promise<void>((resolve) => {
    markClosed = resolve;
  });

  // A held prompt stays tracked until dismissed, so shutdown (or its source
  // being deleted) mid-move still takes it down, and a crash leaves it on
  // disk for the next start's sweep
  let held = false;
  let dismissed: Promise<void> | null = null;
  const dismiss = (): Promise<void> => {
    // Never rejects: a caller awaiting it mid-move must not see a finished
    // move turn into an error, and shutdown must always see it close
    dismissed ??= (async () => {
      try {
        await msg.delete().catch(() => {});
        log.debug("prompt deleted", { messageId: msg.id });
        untrackPrompt(channel.guildId, msg.id);
      } catch (err) {
        log.warn("could not forget prompt", {
          messageId: msg.id,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        markClosed();
      }
    })();
    return dismissed;
  };
  trackPrompt(
    channel.guildId,
    msg.id,
    { channelId: channel.id, autoDelete },
    {
      // A held prompt is mid-move. Shutdown waits on it (closed resolves
      // once the move dismisses it) rather than cut the move short; a deleted
      // source takes it down at once, since the move re-checks and stops.
      stop: (reason) => {
        if (!held) collector.stop(reason);
        else if (reason !== PROMPT_SHUTDOWN_REASON) void dismiss();
      },
      closed,
    },
    opts.sourceMessageId,
  );

  return new Promise((resolve) => {
    collector.on("end", async (_collected: unknown, reason: string) => {
      clearTimeout(deadline);
      await answered;
      const interrupted =
        (reason === PROMPT_SHUTDOWN_REASON || reason === PROMPT_SOURCE_GONE_REASON) &&
        choice === null;
      const progress =
        choice === null
          ? interrupted
            ? undefined
            : opts.holdOnTimeout
          : opts.holdPrompt?.[choice];
      if (autoDelete && progress !== undefined) {
        held = true;
        // Written here even after a click's update, which may have failed and
        // left the question and its buttons up
        await msg.edit({ content: progress, components: [] }).catch(() => {});
        log.debug("prompt held", { messageId: msg.id });
        resolve({ choice, prompted: true, interrupted, dismiss });
        return;
      }
      if (autoDelete) {
        await dismiss();
      } else {
        // If not auto-deleting, strip buttons so it can't be clicked later
        await msg.edit({ components: [] }).catch(() => {});
        log.debug("prompt buttons cleared", { messageId: msg.id });
        untrackPrompt(channel.guildId, msg.id);
        markClosed();
      }
      resolve({ choice, prompted: true, interrupted, dismiss: NOTHING_TO_DISMISS });
    });
  });
}
