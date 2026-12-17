import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModelExchanges, ModelExchangeResource } from '@weiliang0121/capix-model-exchanges';
import { Resource, ResourceOffer } from '@weiliang0121/capix-resources';
import { Node, Resources, Runner, Scene } from '@weiliang0121/capix-runtime';
import { Tool, ToolModelResource } from '@weiliang0121/capix-tool';
import { z } from 'zod';
import { call, contract, final, host, input, reply, result } from './fixture.mjs';

function members(model) {
  const entries = new Map([['first', 'original']]);
  const read = new ResourceOffer({ name: 'tool.test.read', methods: { read: (key) => entries.get(key) } });
  const write = new ResourceOffer({
    name: 'tool.test.write',
    methods: {
      write(key, value) {
        entries.set(key, value);
        return value;
      },
    },
  });
  const lookup = new Node({
    deps: { entry: read.request() },
    run(work) {
      assert.equal(work.resources.entry.write, undefined);
      return work.resources.entry.read();
    },
  });
  const update = new Node({
    deps: { entry: write.request() },
    run(work) {
      assert.equal(work.resources.entry.read, undefined);
      return work.resources.entry.write(work.input.value);
    },
  });
  const tool = new Tool({
    policyVersion: 'entry.v1',
    tools: {
      lookup: { node: lookup, description: 'Read an entry', input: z.strictObject({ key: z.string() }), result: { succeeded: result } },
      update: { node: update, description: 'Write an entry', input: z.strictObject({ key: z.string(), value: z.string() }), result: { succeeded: result } },
    },
  });
  const exchanges = new ModelExchanges();
  const resources = new Resources().register(new Resource(exchanges), ModelExchangeResource).register(new Resource({ exchanges, channel: model.interactions.bind(contract) }), ToolModelResource);
  const captures = [];
  function selectKey(input) {
    captures.push(input.key);
    return input.key;
  }
  const lookupSupply = resources.capture(lookup, selectKey).register(read, (key) => key);
  const updateSupply = resources.capture(update, selectKey);
  return { runner: new Runner(new Scene(tool), resources), read, write, lookupSupply, updateSupply, entries, captures };
}

test('Tool members capture separate read and write endpoints from each selected call', async (t) => {
  const model = host((request) => (request.exchanges.length ? final : reply('batch', [call('a', 'lookup', { key: 'first' }), call('b', 'update', { key: 'second', value: 'new' }), call('c', 'lookup', { key: 'second' })])));
  t.after(async () => {
    await model.interactions.settled();
    model.interactions.close();
  });
  const { runner, write, updateSupply, entries, captures } = members(model);
  updateSupply.register(write, (key) => key);
  runner.build();
  assert.deepEqual(captures, []);
  assert.equal(await runner.run(input), 'finished');
  assert.deepEqual(captures, ['first', 'second', 'second']);
  assert.deepEqual(
    [...entries],
    [
      ['first', 'original'],
      ['second', 'new'],
    ],
  );
  assert.deepEqual(model.sent[1].exchanges[0].feedback, [
    { toolCallId: 'a', ...result('original') },
    { toolCallId: 'b', ...result('new') },
    { toolCallId: 'c', ...result('new') },
  ]);
});

test('Tool build rejects a write member supplied only the read offer even when its sibling supplies write', (t) => {
  const model = host(() => assert.fail('build must not send a request'));
  t.after(() => model.interactions.close());
  const { runner, read, write, lookupSupply, updateSupply, captures, entries } = members(model);
  lookupSupply.register(write, (key) => key);
  updateSupply.register(read, (key) => key);
  assert.throws(() => runner.build(), /tool\.test\.write/);
  assert.deepEqual(captures, []);
  assert.deepEqual([...entries], [['first', 'original']]);
  assert.deepEqual(model.sent, []);
});
