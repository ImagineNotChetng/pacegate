// What Pacegate writes into Claude Code managed settings. Shared by the CLI (enroll) and server (MDM snippet).

export function telemetryEnv(serverUrl, deviceToken) {
  return {
    CLAUDE_CODE_ENABLE_TELEMETRY: '1',
    OTEL_LOGS_EXPORTER: 'otlp',
    OTEL_METRICS_EXPORTER: 'otlp',
    OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
    OTEL_EXPORTER_OTLP_ENDPOINT: String(serverUrl).replace(/\/+$/, ''),
    OTEL_EXPORTER_OTLP_HEADERS: `Authorization=Bearer ${deviceToken}`,
    OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE: 'delta',
  };
}

const q = (s) => `"${String(s).replace(/(["$`])/g, '\\$1')}"`;

/** Hook command string. Absolute node + absolute script; quoted for sh and cmd. */
export function hookCommand(nodePath, binPath, ...args) {
  return [q(nodePath), q(binPath), ...args].join(' ');
}

export const HOOK_EVENTS = {
  SessionStart: { arg: 'session-start', timeout: 5 },
  UserPromptSubmit: { arg: 'prompt', timeout: 5 },
  PreToolUse: { arg: 'tool', timeout: 5, matcher: '*' },
  PreModelSwitch: { arg: 'model-switch', timeout: 5 },
};

/** { hooks: {Event: [matcherGroup]}, statusLine } for this install. */
export function pacegateHooks(nodePath, binPath, { strict = false } = {}) {
  const hooks = {};
  for (const [event, h] of Object.entries(HOOK_EVENTS)) {
    const handler = { type: 'command', command: hookCommand(nodePath, binPath, 'hook', h.arg), timeout: h.timeout };
    // Strict mode: a crashed / timed-out hook blocks instead of letting the action through (Claude Code >= 2.1.295).
    if (strict && event !== 'SessionStart') handler.onFailure = 'block';
    const group = { hooks: [handler] };
    if (h.matcher) group.matcher = h.matcher;
    hooks[event] = [group];
  }
  return {
    hooks,
    statusLine: { type: 'command', command: hookCommand(nodePath, binPath, 'statusline'), padding: 0 },
  };
}

/** true if a hook handler / statusLine command belongs to Pacegate */
export function isPacegateCommand(cmd, binPath) {
  return typeof cmd === 'string' && (binPath ? cmd.includes(binPath) : /[\\/]pacegate[\\/]app[\\/]bin[\\/]pacegate\.js/i.test(cmd));
}
