// What Pacegate writes into Claude Code managed settings: hook entries only (plus a statusLine when the admin
// passes --statusline). No env, no telemetry settings. Shared by the CLI (enroll) and server (MDM snippet).

const q = (s) => `"${String(s).replace(/(["$`])/g, '\\$1')}"`;

/** Hook command string. Absolute node + absolute script; quoted for sh and cmd. */
export function hookCommand(nodePath, binPath, ...args) {
  return [q(nodePath), q(binPath), ...args].join(' ');
}

// gate: true = enforcement hooks (strict mode adds onFailure: "block"). Usage hooks never block anything.
export const HOOK_EVENTS = {
  SessionStart: { arg: 'session-start', timeout: 5 },
  UserPromptSubmit: { arg: 'prompt', timeout: 5, gate: true },
  PreToolUse: { arg: 'tool', timeout: 5, matcher: '*', gate: true },
  PreModelSwitch: { arg: 'model-switch', timeout: 5, gate: true },
  // Metering: read new assistant-message usage from the transcript and report it in the background.
  Stop: { arg: 'usage', timeout: 5 },
  SubagentStop: { arg: 'usage', timeout: 5 },
  PreCompact: { arg: 'usage', timeout: 5 },
  SessionEnd: { arg: 'usage', timeout: 5 },
};

/** { hooks: {Event: [matcherGroup]}, statusLine? } for this install. statusLine only when asked for. */
export function pacegateHooks(nodePath, binPath, { strict = false, statusline = false } = {}) {
  const hooks = {};
  for (const [event, h] of Object.entries(HOOK_EVENTS)) {
    const handler = { type: 'command', command: hookCommand(nodePath, binPath, 'hook', h.arg), timeout: h.timeout };
    // Strict mode: a crashed / timed-out hook blocks instead of letting the action through (Claude Code >= 2.1.295).
    if (strict && h.gate) handler.onFailure = 'block';
    const group = { hooks: [handler] };
    if (h.matcher) group.matcher = h.matcher;
    hooks[event] = [group];
  }
  const out = { hooks };
  if (statusline) out.statusLine = { type: 'command', command: hookCommand(nodePath, binPath, 'statusline'), padding: 0 };
  return out;
}

/** true if a hook handler / statusLine command belongs to Pacegate */
export function isPacegateCommand(cmd, binPath) {
  return typeof cmd === 'string' && (binPath ? cmd.includes(binPath) : /[\\/]pacegate[\\/]app[\\/]bin[\\/]pacegate\.js/i.test(cmd));
}
