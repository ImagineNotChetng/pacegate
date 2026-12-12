import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeManaged, unmergeManaged, findConflicts } from '../../src/cli/managed-settings.js';
import { telemetryEnv, pacegateHooks, hookCommand } from '../../src/shared/managed-block.js';

const BIN = '/Library/Application Support/ClaudeCode/pacegate/app/bin/pacegate.js';
const block = (strict = false) => ({ env: telemetryEnv('https://pg.example.com', 'pgd_tok'), ...pacegateHooks('/usr/local/bin/node', BIN, { strict }) });

const companyExisting = () => ({
  permissions: { deny: ['Bash(rm -rf /)'] },
  env: { HTTPS_PROXY: 'http://proxy:3128', OTEL_LOGS_EXPORTER: 'none' },
  hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: '/opt/acme/check.sh' }] }] },
  statusLine: { type: 'command', command: '/opt/acme/status.sh' },
  companyAnnouncements: ['hello'],
});

test('merge keeps every existing key and hook', () => {
  const { settings, manifest } = mergeManaged(companyExisting(), block(), BIN);
  assert.deepEqual(settings.permissions, { deny: ['Bash(rm -rf /)'] });
  assert.equal(settings.env.HTTPS_PROXY, 'http://proxy:3128');
  assert.equal(settings.env.OTEL_LOGS_EXPORTER, 'otlp');
  assert.equal(settings.env.OTEL_EXPORTER_OTLP_PROTOCOL, 'http/json');
  assert.equal(settings.hooks.PreToolUse.length, 2);
  assert.equal(settings.hooks.PreToolUse[0].hooks[0].command, '/opt/acme/check.sh');
  assert.ok(settings.hooks.UserPromptSubmit[0].hooks[0].command.includes(BIN));
  assert.ok(settings.statusLine.command.includes(BIN));
  assert.deepEqual(settings.companyAnnouncements, ['hello']);
  assert.equal(settings.allowManagedHooksOnly, undefined, 'never set by default');
  assert.equal(manifest.env_prev.OTEL_LOGS_EXPORTER, 'none');
  assert.equal(manifest.env_prev.OTEL_EXPORTER_OTLP_ENDPOINT, null);
  assert.deepEqual(manifest.statusline_prev, { type: 'command', command: '/opt/acme/status.sh' });
  assert.equal(manifest.file_existed, true);
});

test('re-enroll is idempotent and keeps the ORIGINAL previous values', () => {
  const first = mergeManaged(companyExisting(), block(), BIN);
  const second = mergeManaged(first.settings, { ...block(), env: telemetryEnv('https://pg.example.com', 'pgd_new') }, BIN, first.manifest);
  assert.equal(second.settings.hooks.PreToolUse.length, 2, 'no duplicate hooks');
  assert.equal(second.settings.hooks.UserPromptSubmit.length, 1);
  assert.equal(second.settings.env.OTEL_EXPORTER_OTLP_HEADERS, 'Authorization=Bearer pgd_new');
  assert.equal(second.manifest.env_prev.OTEL_LOGS_EXPORTER, 'none');
  assert.deepEqual(second.manifest.statusline_prev, { type: 'command', command: '/opt/acme/status.sh' });
});

test('unmerge restores the original exactly', () => {
  const orig = companyExisting();
  const { settings, manifest } = mergeManaged(orig, block(true), BIN);
  assert.deepEqual(unmergeManaged(settings, manifest), orig);
});

test('fresh file: unmerge returns null so the file can be deleted', () => {
  const { settings, manifest } = mergeManaged(null, block(), BIN);
  assert.equal(manifest.file_existed, false);
  assert.equal(unmergeManaged(settings, manifest), null);
});

test('unmerge keeps keys an admin added after install', () => {
  const { settings, manifest } = mergeManaged(null, block(), BIN);
  settings.model = 'sonnet';
  settings.hooks.Stop = [{ hooks: [{ type: 'command', command: 'echo stop' }] }];
  const out = unmergeManaged(settings, manifest);
  assert.deepEqual(out, { model: 'sonnet', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo stop' }] }] } });
});

test('strict mode adds onFailure: block (not on SessionStart)', () => {
  const b = block(true);
  assert.equal(b.hooks.UserPromptSubmit[0].hooks[0].onFailure, 'block');
  assert.equal(b.hooks.PreToolUse[0].hooks[0].onFailure, 'block');
  assert.equal(b.hooks.SessionStart[0].hooks[0].onFailure, undefined);
  assert.equal(block(false).hooks.UserPromptSubmit[0].hooks[0].onFailure, undefined);
});

test('conflicting OTLP endpoint is detected', () => {
  const want = telemetryEnv('https://pg.example.com', 't');
  assert.equal(findConflicts({ env: { OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otel.corp' } }, want).length, 1);
  assert.equal(findConflicts({ env: { OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: 'https://x' } }, want).length, 1);
  assert.equal(findConflicts({ env: { OTEL_EXPORTER_OTLP_ENDPOINT: 'https://pg.example.com' } }, want).length, 0);
  assert.equal(findConflicts(null, want).length, 0);
});

test('hook command quotes paths with spaces and uses an absolute node', () => {
  assert.equal(hookCommand('/usr/bin/node', BIN, 'hook', 'prompt'), `"/usr/bin/node" "${BIN}" hook prompt`);
  assert.equal(hookCommand('/a"b', '/c$d'), '"/a\\"b" "/c\\$d"');
});
