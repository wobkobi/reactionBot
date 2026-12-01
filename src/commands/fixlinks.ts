// src/commands/fixlinks.ts

import { fixMessageLinks, hasFixableLinks } from "@/media/fixLinks";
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

/** Discord's cap on embeds in one message. */
const MAX_EMBEDS = 10;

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

  const lines = [...fixed.links];
  if (fixed.unembeddable > 0) {
    lines.push(
      fixed.unembeddable > 1
        ? `-# ${fixed.unembeddable} links couldn't be embedded by any mirror.`
        : "-# A link couldn't be embedded by any mirror.",
    );
  }
  await interaction.editReply({
    content: lines.join("\n") || "-# None of those links could be embedded.",
    embeds: fixed.embeds.slice(0, MAX_EMBEDS),
    allowedMentions: { parse: [] },
  });

  log.info("fixed links", {
    context: interaction.context,
    links: fixed.links.length,
    embeds: fixed.embeds.length,
    unembeddable: fixed.unembeddable,
  });
}
