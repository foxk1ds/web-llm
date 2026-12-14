import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCommand, slashMenu, type SlashCommand } from '../lib/commands.ts';

const commands: SlashCommand[] = [
  { name: 'new', description: 'New chat' },
  { name: 'model', arg: '<name>', description: 'Switch', options: ['qwen2.5-coder:3b', 'llama3'] },
];

test('parseCommand', () => {
  assert.deepEqual(parseCommand('/new', commands), { name: 'new', arg: '' });
  assert.deepEqual(parseCommand('  /model  llama3 ', commands), { name: 'model', arg: 'llama3' });
  assert.equal(parseCommand('/home/fox/file.txt', commands), null);
  assert.equal(parseCommand('/unknown', commands), null);
  assert.equal(parseCommand('hello /new', commands), null);
});

test('slashMenu', () => {
  assert.deepEqual(slashMenu('/', commands).map((i) => i.label), ['/new', '/model']);
  assert.deepEqual(slashMenu('/m', commands).map((i) => i.value), ['/model ']);
  assert.equal(slashMenu('/m', commands)[0].complete, false);
  assert.deepEqual(slashMenu('/model qw', commands).map((i) => i.value), ['/model qwen2.5-coder:3b']);
  assert.deepEqual(slashMenu('hi', commands), []);
  assert.deepEqual(slashMenu('/new\nmore', commands), []);
});
