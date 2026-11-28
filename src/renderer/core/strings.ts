// Adapted in part (error and hint texts) from destinygg/chat-gui by destiny.gg,
// CC BY-SA 3.0 (https://creativecommons.org/licenses/by-sa/3.0/). See LICENSE.md.

export const TAG_COLORS = ['green', 'yellow', 'orange', 'red', 'purple', 'blue', 'sky', 'lime', 'pink', 'black'];

/** Colours for whisper tabs (same palette as the official client). */
export const WINDOW_TAG_COLORS = ['green', 'yellow', 'orange', 'purple', 'blue', 'sky', 'lime', 'pink'];

export const ERROR_STRINGS: Record<string, string> = {
  unknown: 'Unknown error, this usually indicates an internal problem :(',
  nopermission: 'You do not have the required permissions to use that',
  protocolerror: 'Invalid or badly formatted',
  needlogin: 'You have to be logged in to use that',
  msgempty: 'Message cannot be empty',
  msgtoolong: 'Message cannot be longer than 512 characters',
  invalidmsg: 'The message was invalid',
  throttled: 'Throttled! You were trying to send messages too fast',
  duplicate: 'The message is identical to the last one you sent',
  submode: 'The channel is currently in subscriber only mode',
  needbanreason: 'Providing a reason for the ban is mandatory',
  privmsgbanned: 'Cannot send private messages while banned',
  requiresocket: 'This chat requires WebSockets',
  toomanyconnections: 'Only 5 concurrent connections allowed',
  socketerror: 'Error contacting server',
  privmsgaccounttooyoung: 'Your account is too recent to send private messages',
  notfound: 'The user was not found',
  notconnected: 'You have to be connected to use that',
  activepoll: 'Poll already started.',
  noactivepoll: 'No poll started.',
  alreadyvoted: 'You have already voted!',
  nochatting: "You aren't allowed to chat. Either you haven't picked a username, or a mod disabled your privileges.",
  duplicatephrase: 'Banned phrase already exists.',
  nophrase: "Banned phrase doesn't exist.",
  invalidphrase: 'Invalid phrase provided. Either the phrase was empty, or its regex was invalid.',
  cantbanprotected: "Protected users can't die.",
};

/** Errors the server sends instead of broadcasting a message we sent. */
export const MESSAGE_REJECTED_ERRORS = new Set([
  'needlogin',
  'nochatting',
  'msgempty',
  'msgtoolong',
  'invalidmsg',
  'muted',
  'submode',
  'throttled',
  'bannedphrase',
  'duplicate',
]);

export const HINTS: string[] = [
  'Type in /help for a list of more commands that do advanced things, like modify your scroll-back size.',
  'Use the tab key to auto-complete names and emotes (for user only completion prepend a @ or hold shift).',
  'Right-click an emote to see its name, who made it, and to favorite it.',
  'Chat messages containing your username will be highlighted.',
  'Use /msg <nick> to send a private message to someone.',
  'Use /ignore <nick> to hide messages from pesky chatters. You can even ignore multiple users at once - /ignore <nick_1> ... <nick_n>!',
  "Mutes are never persistent, don't worry it will pass!",
  `Use the /tag <nick> [<color> <note>] to tag users you like. There are preset colors to choose from ${TAG_COLORS.join(', ')}.`,
  'Right-click a username to see their profile, recent messages and more.',
  'Destiny is an Amazon Associate. He earns a commission on qualifying purchases of any product on Amazon linked in Destiny.gg chat.',
];
