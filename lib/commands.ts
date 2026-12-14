/** A slash command typed in the composer, e.g. `/model qwen2.5-coder:3b`. */
export interface SlashCommand {
  name: string;
  description: string;
  /** Placeholder for the argument, shown in the menu. Omit for commands without one. */
  arg?: string;
  /** Values offered once the command name is typed. */
  options?: string[];
}

export interface SlashMenuItem {
  key: string;
  label: string;
  hint?: string;
  description: string;
  /** Text the composer holds after picking this item. */
  value: string;
  /** True when picking it should run the command instead of waiting for an argument. */
  complete: boolean;
}

/** Splits `/name args` into its parts; null when the text is not a known command. */
export function parseCommand(text: string, commands: SlashCommand[]): { name: string; arg: string } | null {
  const match = /^\/([a-z][\w-]*)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!match) return null;
  const name = match[1].toLowerCase();
  if (!commands.some((c) => c.name === name)) return null;
  return { name, arg: (match[2] ?? '').trim() };
}

/** Menu entries for what is typed so far: command names first, then a command's argument values. */
export function slashMenu(text: string, commands: SlashCommand[]): SlashMenuItem[] {
  if (!text.startsWith('/') || text.includes('\n')) return [];
  const space = text.indexOf(' ');

  if (space === -1) {
    const prefix = text.slice(1).toLowerCase();
    return commands
      .filter((c) => c.name.startsWith(prefix))
      .map((c) => ({
        key: c.name,
        label: `/${c.name}`,
        hint: c.arg,
        description: c.description,
        value: c.arg ? `/${c.name} ` : `/${c.name}`,
        complete: !c.arg,
      }));
  }

  const command = commands.find((c) => c.name === text.slice(1, space).toLowerCase());
  if (!command?.options?.length) return [];
  const prefix = text.slice(space + 1).trimStart().toLowerCase();
  return command.options
    .filter((option) => option.toLowerCase().includes(prefix))
    .map((option) => ({
      key: `${command.name}:${option}`,
      label: option,
      description: '',
      value: `/${command.name} ${option}`,
      complete: true,
    }));
}
