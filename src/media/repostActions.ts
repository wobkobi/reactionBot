// src/media/repostActions.ts

// Author-only edit/delete of moved messages, reached by right-clicking the post
// or its pointer stub (Apps > Edit / Delete). Edit also switches
// the link's embed style.
// Resolved against the persisted repost records, not in-memory collectors, so
// they keep working across restarts. Older posts still carrying a button row
// are handled here too.

import { appendDeletionLog } from "@/media/audit";
import {
  buildStyledUrl,
  findStyledLink,
  StyledLink,
  styleOptions,
  toggleLabel,
} from "@/media/embedStyle";
import { findRepostForMessage, removeRepost, RepostRecord, saveRepost } from "@/media/repostStore";
import { createLogger } from "@/utils/log";
import { respond } from "@/utils/respond";
import {
  ButtonInteraction,
  GuildTextBasedChannel,
  InteractionType,
  LabelBuilder,
  Message,
  MessageContextMenuCommandInteraction,
  MessageFlags,
  ModalBuilder,
  ModalSubmitInteraction,
  RepliableInteraction,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";

const log = createLogger("media/repostActions");

/** Custom ID of the Edit button on messages moved before the buttons were dropped. */
export const EDIT_BUTTON_ID = "repost:edit";
/** Custom ID of the Delete button on messages moved before the buttons were dropped. */
export const DELETE_BUTTON_ID = "repost:delete";
/**
 * Prefix of the edit modal's custom ID; the moved message ID is appended. The
 * modal can be opened from a context menu, where the submit interaction is not
 * attached to a message, so the target has to be carried in the ID itself.
 */
export const EDIT_MODAL_PREFIX = "repost:editmodal:";
/** Custom ID of the text input inside the edit modal. */
export const EDIT_INPUT_ID = "repost:editinput";
/** Custom ID of the edit modal's embed style dropdown. */
const STYLE_INPUT_ID = "repost:styleinput";
/** Custom ID of the edit modal's translation/high-quality dropdown. */
const TOGGLE_INPUT_ID = "repost:toggleinput";

/** Discord's message content cap, minus headroom for the mention prefix. */
const EDIT_MAX_LENGTH = 1_900;

/**
 * Longest the Edit command waits on fetching the post before giving up,
 * leaving room inside the 3s it has to open the modal.
 */
const MODAL_FETCH_MS = 2_000;

/** Shown when the target message has no persisted record. */
const NO_RECORD_MESSAGE =
  "⚠️ This isn't a moved post, or its record is gone - it can't be changed.";

/**
 * Sends an ephemeral notice on any repliable interaction, without throwing -
 * see {@link respond}. A delete is acknowledged before it runs (the caller may
 * have right-clicked the very message being removed), so a refused
 * acknowledgement must not take the delete down with it.
 * @param interaction - The interaction to answer.
 * @param content - The message to show.
 * @returns A promise that resolves once the notice is sent or dropped.
 */
async function notify(interaction: RepliableInteraction, content: string): Promise<void> {
  await respond(interaction, {
    content,
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}

/**
 * Whether the message is this bot's public answer to a slash or context-menu
 * command (a /fix or Fix reply) that the caller ran. Those carry no
 * repost record, so the record lookup alone would refuse them.
 * @param interaction - The context-menu interaction, for the caller and bot.
 * @param message - The right-clicked message.
 * @returns True when the caller may take the message down as their own.
 */
function isCallersCommandReply(
  interaction: MessageContextMenuCommandInteraction,
  message: Message,
): boolean {
  const meta = message.interactionMetadata;
  return (
    message.author.id === interaction.client.user.id &&
    meta?.type === InteractionType.ApplicationCommand &&
    meta.user.id === interaction.user.id
  );
}

/**
 * Resolves the repost the interaction targets and checks the caller owns it,
 * answering with the reason when either fails.
 * @param interaction - The interaction to authorise and, on failure, answer.
 * @param guildId - Guild the interaction came from.
 * @param messageId - The moved message or its pointer stub.
 * @returns The moved message ID and record, or `null` when refused.
 */
async function resolveOwnedRepost(
  interaction: RepliableInteraction,
  guildId: string,
  messageId: string,
): Promise<{ movedMessageId: string; record: RepostRecord } | null> {
  const found = findRepostForMessage(guildId, messageId);
  if (!found) {
    await notify(interaction, NO_RECORD_MESSAGE);
    return null;
  }
  if (interaction.user.id !== found.record.authorId) {
    // Name the author so the caller knows whose post it is, without pinging
    // them for a stranger's failed attempt.
    await notify(interaction, `Only <@${found.record.authorId}> can edit or delete this post.`);
    return null;
  }
  return found;
}

/**
 * Persists the record that lets the original author edit/delete the moved
 * message later.
 * @param moved - The moved message in the target channel.
 * @param authorId - The original author, the only user allowed to act on it.
 * @param originalMessageId - ID of the deleted original, for the audit log.
 * @param sourceChannelId - Channel the link came from (where the stub lives).
 * @param [stubId] - Optional pointer stub to delete alongside the repost.
 */
export function registerRepostActions(
  moved: Message<true>,
  authorId: string,
  originalMessageId: string,
  sourceChannelId: string,
  stubId?: string,
): void {
  saveRepost(moved.guildId, moved.id, {
    authorId,
    originalMessageId,
    sourceChannelId,
    repostChannelId: moved.channelId,
    stubMessageId: stubId,
    createdAt: new Date().toISOString(),
  });
  log.debug("registered repost actions", { movedId: moved.id, authorId });
}

/**
 * Splits a moved message's content into the bot's prefix line ("from <@id>")
 * and the author-editable text below it. Relies on the blank line the
 * moved-content builder puts between them.
 * @param content - Full content of the moved message.
 * @returns The prefix line and the author's text.
 */
function splitMovedContent(content: string): { prefix: string; text: string } {
  const [prefix, ...rest] = content.split("\n\n");
  return { prefix, text: rest.join("\n\n") };
}

/**
 * Resolves a channel by ID. Fetched rather than read off the cache: a thread
 * that has since been archived drops out of it, and a cache miss here reads as
 * "the post is gone" on a post that is still sitting there.
 * @param interaction - Any interaction, used for its client.
 * @param channelId - The channel to resolve.
 * @returns The channel, or `null` when it is gone or unreachable.
 */
async function fetchTextChannel(
  interaction: RepliableInteraction,
  channelId: string,
): Promise<GuildTextBasedChannel | null> {
  const channel = await interaction.client.channels.fetch(channelId).catch(() => null);
  return channel?.isTextBased() ? (channel as GuildTextBasedChannel) : null;
}

/**
 * Waits on a promise for at most `ms`.
 * @param promise - The work to wait on.
 * @param ms - The longest wait.
 * @returns The promise's value, or `null` when it took longer.
 */
async function withinMs<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches a moved message from the channel its record names.
 * @param interaction - Any interaction, used for its client.
 * @param record - The stored record naming the repost channel.
 * @param movedMessageId - ID of the moved message to fetch.
 * @returns The message, or `null` when it is gone or unreachable.
 */
async function fetchMoved(
  interaction: RepliableInteraction,
  record: RepostRecord,
  movedMessageId: string,
): Promise<Message | null> {
  const channel = await fetchTextChannel(interaction, record.repostChannelId);
  return (await channel?.messages.fetch(movedMessageId).catch(() => null)) ?? null;
}

/**
 * Deletes a moved post and its pointer stub, and records the deletion.
 * @param interaction - The interaction that asked for the delete.
 * @param guildId - Guild the post lives in.
 * @param movedMessageId - ID of the moved message.
 * @param record - Its stored record.
 * @returns A promise that resolves once the deletion is complete.
 */
async function deleteRepost(
  interaction: RepliableInteraction,
  guildId: string,
  movedMessageId: string,
  record: RepostRecord,
): Promise<void> {
  // Remove the record and audit BEFORE deleting: our own delete fires the
  // messageDelete cleanup handler, which must not find the record and
  // double-process it.
  removeRepost(guildId, movedMessageId);
  appendDeletionLog(guildId, {
    originalMessageId: record.originalMessageId,
    originalChannelId: record.sourceChannelId,
    repostMessageId: movedMessageId,
    repostChannelId: record.repostChannelId,
    stubMessageId: record.stubMessageId,
    deletedAt: new Date().toISOString(),
  });

  const moved = await fetchMoved(interaction, record, movedMessageId);
  await moved?.delete().catch(() => {});

  if (record.stubMessageId) {
    const channel = await fetchTextChannel(interaction, record.sourceChannelId);
    const stub = await channel?.messages.fetch(record.stubMessageId).catch(() => null);
    await stub?.delete().catch(() => {});
  }

  log.info("author deleted repost", { guildId }, { movedId: movedMessageId });
}

/**
 * Builds the two style dropdowns for a post's link: the embed style, and the
 * family's on/off switch (translation or high quality), each preset to what
 * the link shows now.
 * @param link - The post's styled link.
 * @returns The two labelled dropdowns.
 */
function styleLabels(link: StyledLink): [LabelBuilder, LabelBuilder] {
  const style = new StringSelectMenuBuilder()
    .setCustomId(STYLE_INPUT_ID)
    .setRequired(false)
    .addOptions(
      styleOptions(link.family).map((o) => ({
        // Discord refuses an empty option value, so the full embed's "" travels as "full"
        value: o.value || "full",
        label: o.label,
        description: o.description,
        default: o.value === link.style,
      })),
    );
  const toggle = new StringSelectMenuBuilder()
    .setCustomId(TOGGLE_INPUT_ID)
    .setRequired(false)
    .addOptions(
      { value: "on", label: "On", default: link.toggle },
      { value: "off", label: "Off", default: !link.toggle },
    );
  return [
    new LabelBuilder().setLabel("Embed style").setStringSelectMenuComponent(style),
    new LabelBuilder()
      .setLabel(toggleLabel(link.family))
      .setDescription(
        link.family === "tiktok"
          ? "Sharper video, but some devices can't play it"
          : "Only posts in another language change",
      )
      .setStringSelectMenuComponent(toggle),
  ];
}

/**
 * Opens the edit modal, seeded with the moved message's current text, plus
 * the style dropdowns when its link has styles to pick from. The moved
 * message ID rides in the modal's custom ID so the submit handler knows what
 * to rewrite.
 * @param interaction - The interaction to show the modal on.
 * @param movedMessageId - ID of the moved message being edited.
 * @param currentText - Text to prefill, already stripped of the prefix line.
 * @returns A promise that resolves once the modal is shown.
 */
async function showEditModal(
  interaction: ButtonInteraction | MessageContextMenuCommandInteraction,
  movedMessageId: string,
  currentText: string,
): Promise<void> {
  const input = new TextInputBuilder()
    .setCustomId(EDIT_INPUT_ID)
    .setStyle(TextInputStyle.Paragraph)
    .setValue(currentText.slice(0, EDIT_MAX_LENGTH))
    .setMaxLength(EDIT_MAX_LENGTH)
    .setRequired(true);
  const modal = new ModalBuilder()
    .setCustomId(`${EDIT_MODAL_PREFIX}${movedMessageId}`)
    .setTitle("Edit your post")
    .addLabelComponents(new LabelBuilder().setLabel("Message").setTextInputComponent(input));
  const link = findStyledLink(currentText);
  if (link) modal.addLabelComponents(...styleLabels(link));
  await interaction.showModal(modal);
}

/**
 * Reads a dropdown's pick from a modal submit. Dropdowns are optional and
 * only sent for posts with a styled link, so a missing one reads as no pick.
 * @param interaction - The modal submit interaction.
 * @param customId - The dropdown's custom ID.
 * @returns The picked value, or `null` when there is none.
 */
function pickedValue(interaction: ModalSubmitInteraction, customId: string): string | null {
  try {
    return interaction.fields.getStringSelectValues(customId)[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Applies the modal's style picks to the styled link in the new text. Picks
 * apply to whatever styled link the edited text still holds, so a poster who
 * also pasted a different link gets the style on that one.
 * @param interaction - The modal submit interaction.
 * @param text - The poster's new text.
 * @param authorId - The poster, for their X frontend.
 * @returns The text with the link restyled, or unchanged when it has none.
 */
function applyStylePicks(
  interaction: ModalSubmitInteraction,
  text: string,
  authorId: string,
): string {
  const link = findStyledLink(text);
  if (!link) return text;
  const style = pickedValue(interaction, STYLE_INPUT_ID);
  const toggle = pickedValue(interaction, TOGGLE_INPUT_ID);
  const url = buildStyledUrl(
    link,
    style === null ? link.style : style === "full" ? "" : style,
    toggle === null ? link.toggle : toggle === "on",
    authorId,
  );
  // Inserted through a function so a "$" in the URL isn't read as a
  // replacement pattern (see rewriteContent)
  return text.replace(link.url, () => url);
}

/**
 * Handles the "Delete" context-menu command: removes the moved post and
 * its stub, for the original author only. Also removes the bot's reply to a
 * command the caller ran, such as /fix, which has no record to check against.
 * @param interaction - The context-menu interaction.
 * @returns A promise that resolves once the delete is handled.
 */
export async function handleDeletePostCommand(
  interaction: MessageContextMenuCommandInteraction,
): Promise<void> {
  if (!interaction.inGuild()) return;
  if (isCallersCommandReply(interaction, interaction.targetMessage)) {
    const removed = await interaction.targetMessage.delete().then(
      () => true,
      () => false,
    );
    await notify(interaction, removed ? "🗑️ Deleted." : "⚠️ Couldn't delete that message.");
    if (removed) log.info("caller deleted command reply", { guildId: interaction.guildId });
    return;
  }
  const owned = await resolveOwnedRepost(
    interaction,
    interaction.guildId,
    interaction.targetMessage.id,
  );
  if (!owned) return;

  // Acknowledge before deleting: the caller may have right-clicked the very
  // message being removed, and an unanswered interaction shows as failed.
  await notify(interaction, "🗑️ Deleted.");
  await deleteRepost(interaction, interaction.guildId, owned.movedMessageId, owned.record);
}

/**
 * Handles the "Edit" context-menu command: opens the edit modal for the
 * original author only.
 * @param interaction - The context-menu interaction.
 * @returns A promise that resolves once the modal is shown or the refusal sent.
 */
export async function handleEditPostCommand(
  interaction: MessageContextMenuCommandInteraction,
): Promise<void> {
  if (!interaction.inGuild()) return;
  if (isCallersCommandReply(interaction, interaction.targetMessage)) {
    await notify(
      interaction,
      "⚠️ Command replies can't be edited - use Delete and run the command again.",
    );
    return;
  }
  const owned = await resolveOwnedRepost(
    interaction,
    interaction.guildId,
    interaction.targetMessage.id,
  );
  if (!owned) return;

  // A modal cannot be deferred, so it has to open inside the interaction's 3s.
  // Right-clicking the post itself carries its text, so no fetch is needed;
  // only the stub, whose text is not the post's, needs the post fetched, and
  // a fetch slow enough to miss the deadline is given up on.
  const target = interaction.targetMessage;
  const content =
    target.id === owned.movedMessageId
      ? target.content
      : (
          await withinMs(
            fetchMoved(interaction, owned.record, owned.movedMessageId),
            MODAL_FETCH_MS,
          )
        )?.content;
  if (content === undefined) {
    await notify(
      interaction,
      "⚠️ Couldn't load that post - it may be gone. Try right-clicking the post itself.",
    );
    return;
  }
  await showEditModal(interaction, owned.movedMessageId, splitMovedContent(content).text);
}

/**
 * Handles clicks on the Edit/Delete buttons carried by messages moved before
 * those buttons were dropped. Same rules as the context-menu commands.
 * @param interaction - The button interaction.
 * @returns A promise that resolves once the click is fully handled.
 */
export async function handleRepostButton(interaction: ButtonInteraction): Promise<void> {
  if (!interaction.inGuild()) return;
  const owned = await resolveOwnedRepost(interaction, interaction.guildId, interaction.message.id);
  if (!owned) return;

  if (interaction.customId === DELETE_BUTTON_ID) {
    await notify(interaction, "🗑️ Deleted.");
    await deleteRepost(interaction, interaction.guildId, owned.movedMessageId, owned.record);
    return;
  }
  if (interaction.customId === EDIT_BUTTON_ID) {
    await showEditModal(
      interaction,
      owned.movedMessageId,
      splitMovedContent(interaction.message.content).text,
    );
  }
}

/**
 * Handles the edit modal submit: rewrites the moved message with the new text
 * while keeping the mention prefix (still without pinging). The target is read
 * back out of the modal's custom ID, since a modal opened from a context menu
 * carries no message of its own.
 * @param interaction - The modal submit interaction.
 * @returns A promise that resolves once the message is updated.
 */
export async function handleRepostEditModal(interaction: ModalSubmitInteraction): Promise<void> {
  if (!interaction.inGuild()) return;

  const movedMessageId = interaction.customId.slice(EDIT_MODAL_PREFIX.length);
  const owned = await resolveOwnedRepost(interaction, interaction.guildId, movedMessageId);
  if (!owned) return;

  const typed = interaction.fields.getTextInputValue(EDIT_INPUT_ID).trim();
  if (!typed) {
    await notify(interaction, "⚠️ The post can't be empty - use Delete instead.");
    return;
  }
  const newText = applyStylePicks(interaction, typed, owned.record.authorId);

  // Fetching and editing the post can outlast the 3s a submit has to be
  // answered in; notify edits the deferral once there is something to say
  await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => undefined);
  const moved = await fetchMoved(interaction, owned.record, owned.movedMessageId);
  if (!moved) {
    await notify(interaction, "⚠️ That post is gone, so there's nothing to edit.");
    return;
  }

  // An unanswered modal submit shows the author a bare "something went wrong",
  // so a failed edit has to be reported rather than thrown past them.
  const { prefix } = splitMovedContent(moved.content);
  try {
    await moved.edit({ content: `${prefix}\n\n${newText}`, allowedMentions: { parse: [] } });
  } catch (err) {
    log.warn("failed to edit repost", {
      guildId: interaction.guildId,
      movedId: owned.movedMessageId,
      error: err instanceof Error ? err.message : String(err),
    });
    await notify(interaction, "⚠️ That edit wouldn't go through - the post is unchanged.");
    return;
  }
  await notify(interaction, "✅ Updated.");
  log.info(
    "author edited repost",
    { guildId: interaction.guildId, by: interaction.user.username },
    { movedId: owned.movedMessageId },
  );
}
