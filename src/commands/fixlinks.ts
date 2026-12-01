// src/commands/fixlinks.ts

import { FixedLinks, fixMessageLinks, hasFixableLinks, sendFixReply } from "@/media/fixLinks";
import { createLogger } from "@/utils/log";
import {
  ApplicationCommandType,
  ApplicationIntegrationType,
  ContextMenuCommandBuilder,
  InteractionContextType,
  MessageContextMenuCommandInteraction,
  MessageFlags,
} from "discord.js";

const log = createLogger("commands/fixlinks");

/** Discord's cap on message length, less room for the notes under the links. */
const LINKS_MAX_CHARS = 2000 - 120;

/**
 * The reply text: fixed links one per line, as many as fit, then small notes
 * for any that did not fit or could not be embedded. Rewritten links run
 * longer than the originals, so a message packed with links can overflow.
 * @param fixed - The fix result.
 * @returns The reply text, empty when there are no links and nothing to note.
 */
function linkListText(fixed: FixedLinks): string {
  const kept: string[] = [];
  let length = 0;
  for (const link of fixed.links) {
    if (length + link.length + 1 > LINKS_MAX_CHARS) break;
    kept.push(link);
    length += link.length + 1;
  }
  const dropped = fixed.links.length - kept.length;
  if (dropped > 0) kept.push(`-# ${dropped} more didn't fit in one message.`);
  // Only noted alongside something that worked; on its own the asker gets
  // the private empty note instead
  if (fixed.unembeddable > 0 && (fixed.links.length > 0 || fixed.embeds.length > 0)) {
    kept.push(
      fixed.unembeddable > 1
        ? `-# ${fixed.unembeddable} links couldn't be embedded by any mirror.`
        : "-# A link couldn't be embedded by any mirror.",
    );
  }
  return kept.join("\n");
}

/**
 * Right-click > Apps > Fix links. Installable to a user account as well as a
 * server, so it works in DMs and group DMs, where the bot cannot see messages
 * on its own and only gets the one it is invoked on.
 */
export const data = new ContextMenuCommandBuilder()
  .setName("Fix links")
  .setType(ApplicationCommandType.Message)
  .setIntegrationTypes(
    ApplicationIntegrationType.GuildInstall,
    ApplicationIntegrationType.UserInstall,
  )
  .setContexts(
    InteractionContextType.Guild,
    InteractionContextType.BotDM,
    InteractionContextType.PrivateChannel,
  );

/**
 * Executes "Fix links": replies under the message with its links rewritten to
 * embeddable mirrors, visible to everyone in the chat. Nothing-to-fix answers
 * go only to the person asking, so a misclick leaves no trace in the chat.
 * @param interaction - The context-menu interaction.
 * @returns A promise that resolves once the reply is sent.
 */
export async function execute(interaction: MessageContextMenuCommandInteraction): Promise<void> {
  const content = interaction.targetMessage.content;
  if (!hasFixableLinks(content)) {
    await interaction.reply({
      content: "There are no links in that message I can fix.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // Instagram and Facebook checks hit the network and can outlast the 3s
  // interaction deadline
  await interaction.deferReply();
  const fixed = await fixMessageLinks(content, interaction.user.id);
  await sendFixReply(
    interaction,
    linkListText(fixed),
    fixed,
    "None of the links in that message could be embedded by any mirror.",
  );

  log.info("fixed links", {
    context: interaction.context,
    links: fixed.links.length,
    embeds: fixed.embeds.length,
    unembeddable: fixed.unembeddable,
  });
}
