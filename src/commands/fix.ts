// src/commands/fix.ts

import { applyFixedLinks, fixMessageLinks, hasFixableLinks, sendFixReply } from "@/media/fixLinks";
import { createLogger } from "@/utils/log";
import {
  ApplicationIntegrationType,
  ChatInputCommandInteraction,
  InteractionContextType,
  MessageFlags,
  SlashCommandBuilder,
} from "discord.js";

const log = createLogger("commands/fix");

/**
 * /fix <text>: posts the text with its links rewritten to embeddable mirrors.
 * The send-it-yourself counterpart of the "Fix links" right-click entry, and
 * installable to a user account the same way, so it works in DMs too.
 */
export const data = new SlashCommandBuilder()
  .setName("fix")
  .setDescription("Post a message with its links fixed so they embed")
  .addStringOption((o) =>
    o
      .setName("text")
      .setDescription("A link, or a message with links in it")
      .setRequired(true)
      .setMaxLength(2000),
  )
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
 * Executes /fix: replies publicly with the text, links fixed. Text with
 * nothing to fix gets a private note instead, so the chat only ever sees a
 * message that changed something.
 * @param interaction - The slash-command interaction.
 * @returns A promise that resolves once the reply is sent.
 */
export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const text = interaction.options.getString("text", true);
  if (!hasFixableLinks(text)) {
    await interaction.reply({
      content: "There are no links in that I can fix.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // Instagram and Facebook checks hit the network and can outlast the 3s
  // interaction deadline
  await interaction.deferReply();
  const fixed = await fixMessageLinks(text, interaction.user.id);

  // Rewritten links can be longer than the originals, so text near the
  // 2000-char limit is cut rather than refused. With no link swapped, the
  // text would only repeat what was typed, so it is left out unless a
  // Facebook preview embed goes with it.
  const changed = fixed.replacements.size > 0 || fixed.embeds.length > 0;
  const content = changed ? applyFixedLinks(text, fixed) : "";
  await sendFixReply(
    interaction,
    content.length > 2000 ? `${content.slice(0, 1999)}…` : content,
    fixed,
    "None of the links in that could be embedded by any mirror.",
  );

  log.info("fixed links", {
    context: interaction.context,
    links: fixed.links.length,
    embeds: fixed.embeds.length,
    unembeddable: fixed.unembeddable,
  });
}
