import type { AiAdvisorActionType } from './types';

export type AdvisorSlashCommandName = 'reply' | 'activity' | 'todo' | 'due';

export interface AdvisorSlashCommandDef {
  name: AdvisorSlashCommandName;
  slash: `/${AdvisorSlashCommandName}`;
  actionType: AiAdvisorActionType;
  label: string;
  description: string;
  placeholder: string;
  defaultPrompt: string;
}

export const ADVISOR_SLASH_COMMANDS: readonly AdvisorSlashCommandDef[] = [
  {
    name: 'reply',
    slash: '/reply',
    actionType: 'SEND_EXTERNAL_REPLY',
    label: 'reply',
    description: "Draft a customer reply in the customer's language from your guidance.",
    placeholder: '/reply Tell AI what you want to say to the customer...',
    defaultPrompt:
      'ช่วยร่างข้อความตอบกลับลูกค้าให้สุภาพ มืออาชีพ และตรงภาษาของลูกค้าโดยอ้างอิงข้อมูลสินค้าจริงในแค็ตตาล็อก',
  },
  {
    name: 'activity',
    slash: '/activity',
    actionType: 'LOG_ACTIVITY',
    label: 'activity',
    description: 'Draft a concise Activity Log update for this deal card.',
    placeholder: '/activity Describe the key progress to record in Activity...',
    defaultPrompt:
      'ช่วยเรียบเรียงข้อความบันทึกความคืบหน้าสำหรับลง Activity Log ของการ์ดนี้โดยเฉพาะ',
  },
  {
    name: 'todo',
    slash: '/todo',
    actionType: 'CREATE_TODO',
    label: 'todo',
    description: 'Draft an actionable To-Do task for the team.',
    placeholder: '/todo Describe the follow-up task to assign...',
    defaultPrompt:
      'ช่วยร่างรายการ To-Do 1 ข้อที่ชัดเจนและลงมือทำได้ทันทีสำหรับงานนี้',
  },
  {
    name: 'due',
    slash: '/due',
    actionType: 'SET_DUE_DATE',
    label: 'due',
    description: 'Propose and set the next follow-up Due Date.',
    placeholder: '/due Specify the target follow-up date or milestone...',
    defaultPrompt:
      'ช่วยกำหนดวันนัดติดตามงาน (Due Date) ที่เหมาะสมสำหรับดีลนี้พร้อมเหตุผลสั้นๆ',
  },
] as const;

const COMMAND_BY_NAME = new Map<AdvisorSlashCommandName, AdvisorSlashCommandDef>(
  ADVISOR_SLASH_COMMANDS.map((cmd) => [cmd.name, cmd])
);

export interface ParsedAdvisorSlashCommand {
  command: AdvisorSlashCommandDef | null;
  actionType: AiAdvisorActionType | null;
  instruction: string;
}

/**
 * Parses leading slash commands such as:
 *   "/reply ฉันจะตอบประมาณว่า โรงงานมีแต่ Aloe Vera Gel..."
 *   "/activity ลูกค้าคอนเฟิร์มตัวอย่างแล้ว"
 *   "/todo เช็กร้านตัวแทนในพัทยา"
 *   "/due นัดตามผลวันศุกร์"
 */
export function parseAdvisorSlashCommand(rawInput: string): ParsedAdvisorSlashCommand {
  const trimmed = (rawInput || '').trim();
  if (!trimmed.startsWith('/')) {
    return { command: null, actionType: null, instruction: trimmed };
  }

  const match = trimmed.match(/^\/([a-z]+)(?:\s+([\s\S]*))?$/i);
  if (!match) {
    return { command: null, actionType: null, instruction: trimmed };
  }

  const cmdKey = match[1].toLowerCase() as AdvisorSlashCommandName;
  const def = COMMAND_BY_NAME.get(cmdKey) ?? null;
  if (!def) {
    return { command: null, actionType: null, instruction: trimmed };
  }

  return {
    command: def,
    actionType: def.actionType,
    instruction: (match[2] || '').trim(),
  };
}

/**
 * Detects whether the composer should open the `/` slash-command dropup menu.
 * Opens only while the user is typing a command token at the start (e.g. "/", "/r", "/rep"),
 * and closes once they press Space to type their guidance (e.g. "/reply ...").
 */
export function getAdvisorSlashMenuState(rawInput: string): {
  isOpen: boolean;
  query: string;
  matches: AdvisorSlashCommandDef[];
} {
  const leading = rawInput.replace(/^\s+/, '');
  if (!leading.startsWith('/')) {
    return { isOpen: false, query: '', matches: [] };
  }

  // Close dropup as soon as there is whitespace or newline after the slash command
  if (/\s/.test(leading)) {
    return { isOpen: false, query: '', matches: [] };
  }

  const query = leading.slice(1).toLowerCase();
  const matches = ADVISOR_SLASH_COMMANDS.filter(
    (cmd) =>
      cmd.name.startsWith(query) ||
      cmd.name.includes(query) ||
      cmd.description.toLowerCase().includes(query)
  );

  return {
    isOpen: matches.length > 0,
    query,
    matches,
  };
}

/**
 * Applies a selected slash command into the input box WITHOUT losing any guidance text
 * the user may have already typed (or replaces an existing `/xxx` prefix cleanly).
 */
export function applyAdvisorSlashCommand(
  currentInput: string,
  commandName: AdvisorSlashCommandName
): string {
  const prefix = `/${commandName} `;
  const trimmed = currentInput.trimStart();

  // If user was typing a partial `/re` token with no trailing text, replace it cleanly
  if (/^\/[a-z]*$/i.test(trimmed)) {
    return prefix;
  }

  // If user already had a different valid `/cmd rest...`, swap just the command prefix
  const existing = trimmed.match(/^\/([a-z]+)\s+([\s\S]*)$/i);
  if (existing && COMMAND_BY_NAME.has(existing[1].toLowerCase() as AdvisorSlashCommandName)) {
    return `${prefix}${existing[2]}`;
  }

  // Otherwise prepend `/cmd ` before any existing plain text
  return trimmed ? `${prefix}${trimmed}` : prefix;
}
