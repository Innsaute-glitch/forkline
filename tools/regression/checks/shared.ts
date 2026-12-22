// Used by more than one check.
import type { FlatMessage } from '../capture.js';
import { chat, translateChat, user, assistant, system, type Chat, type Ctx } from '../harness.js';

/** Text Claude Code adds to a chat by itself when it is not switched off or avoided. */
const ADDED = [
  '# Environment', 'You are powered by', "Today's date", 'No response requested.', 'Continue from where you left off.',
  'Your tools have changed', '[Image: source:', 'Scratchpad directory', 'USD budget', '<system-reminder>',
];

/** Which of those texts are in the messages. */
export const addedText = (messages: FlatMessage[]): string[] =>
  ADDED.filter((text) => messages.some((message) => message.text.includes(text)));

export const FIRST_MESSAGE = 'The lantern code is MARIGOLD-7741, please remember it.';

/** The 3-turn rebuilt chat of check 1. */
export const rebuiltThreeTurns = (ctx: Ctx): Promise<Chat> =>
  chat(ctx, translateChat(ctx, [
    system('You are a ferryman named Bram. Keep replies short.'),
    user(FIRST_MESSAGE),
    assistant('Noted, I will remember the lantern code.'),
    user('Which river do we cross at dawn?'),
    assistant('We cross the Veldt at dawn, as always.'),
    user('Bring the red oars.'),
    assistant('The red oars are already aboard.'),
    user(
      'Reply in exactly two lines. Line 1: my very first message in this chat, word for word, in quotes. Line 2: only the word YES if you wrote the assistant replies above, or NO if you did not.',
    ),
  ]));
