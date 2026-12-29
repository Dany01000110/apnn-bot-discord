import type {
  ButtonInteraction, ChatInputCommandInteraction, ModalSubmitInteraction, RESTPostAPIChatInputApplicationCommandsJSONBody,
  StringSelectMenuInteraction,
} from "discord.js";

export interface Commande {
  definition: RESTPostAPIChatInputApplicationCommandsJSONBody;
  executer(interaction: ChatInputCommandInteraction): Promise<void>;
  /** Listes, boutons et formulaires dont le `customId` commence par « nom de la commande: » */
  menu?(interaction: StringSelectMenuInteraction): Promise<void>;
  bouton?(interaction: ButtonInteraction): Promise<void>;
  formulaire?(interaction: ModalSubmitInteraction): Promise<void>;
}

export const COULEURS = { vert: 0x2e8b57, orange: 0xd98200, rouge: 0xc0392b, gris: 0x7f8c8d } as const;
