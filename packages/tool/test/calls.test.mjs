import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { Group, Resources, Runner, Scene } from '@weiliang0121/capix-runtime';
import { ModelExchanges } from '@weiliang0121/capix-model-exchanges';
import { Tool, prepareToolCalls as rootPrepare } from '@weiliang0121/capix-tool';
import { prepareToolCalls, assertToolFeedbackBytes, ToolBudgetError } from '@weiliang0121/capix-tool/calls';
import { call, member, input, result } from './fixture.mjs';

const policyVersion = 'calls.v1';
const valid = call('a', 'lookup', { key: 'hello' });
const invalid = call('b', 'lookup', { key: 42 });

test('call declarations alone give a fixed exchange catalog and a detached preflight function', () => {
  assert.equal(rootPrepare, prepareToolCalls);
  const lookup = { description: 'Lookup', input: z.strictObject({ key: z.string() }) };
  const imageContext = { retainLatestToolImages: 1 };
  const tools = { lookup };
  const prepared = prepareToolCalls({ tools, policyVersion, imageContext });
  const { catalog, checkToolCall } = prepared;
  assert.ok(Object.isFrozen(prepared) && Object.isFrozen(catalog) && Object.isFrozen(catalog.tools));
  assert.ok(Object.isFrozen(catalog.tools[0].parameters.properties.key));
  const exchanges = new ModelExchanges();
  const origin = exchanges.begin('independent', { request: input.request, catalog });
  assert.deepEqual(exchanges.origin(origin).catalog, catalog);
  assert.equal(prepareToolCalls({ tools, policyVersion, imageContext }).catalog.digest, catalog.digest);
  assert.notEqual(prepareToolCalls({ tools, policyVersion: 'calls.v2', imageContext }).catalog.digest, catalog.digest);
  assert.notEqual(prepareToolCalls({ tools, policyVersion }).catalog.digest, catalog.digest);
  lookup.description = 'Changed';
  lookup.input = z.strictObject({ key: z.number() });
  delete tools.lookup;
  imageContext.retainLatestToolImages = 0;
  assert.equal(catalog.imageContext.retainLatestToolImages, 1);
  assert.equal(catalog.tools[0].description, 'Lookup');
  assert.deepEqual(checkToolCall(valid), { kind: 'accepted', name: 'lookup', input: { key: 'hello' } });
  assert.equal(checkToolCall(invalid).kind, 'rejected');
});

test('a Group can claim members after preflight and reject a mixed batch before invoking either child', async () => {
  const observed = [];
  const lookup = member('lookup', ({ key }) => {
    observed.push(key);
    return { text: key };
  });
  const { checkToolCall } = prepareToolCalls({ tools: { lookup }, policyVersion });
  assert.equal(checkToolCall(valid).kind, 'accepted');
  assert.deepEqual(observed, []);
  const group = new Group({
    async run(work) {
      const batch = work.input.map(checkToolCall);
      if (batch.some((item) => item.kind === 'rejected')) return 'rejected';
      for (const item of batch) await work.children.invoke(lookup.node, item.input);
      return 'executed';
    },
  }).add(lookup.node);
  const runner = new Runner(new Scene(group), new Resources()).build();
  assert.equal(await runner.run([valid, invalid]), 'rejected');
  assert.deepEqual(observed, []);
  assert.equal(await runner.run([valid]), 'executed');
  assert.deepEqual(observed, ['hello']);
});

test('Tool uses identical declarations and preflight feedback while retaining the preset catalog identities', () => {
  const lookup = member('lookup', () => assert.fail('preflight must not execute'));
  const configuration = { tools: { lookup }, policyVersion };
  const prepared = prepareToolCalls(configuration);
  const tool = new Tool(configuration);
  const handoff = new Tool({ tools: { lookup: member('lookup', () => assert.fail()) }, policyVersion, afterTools: 'return' });
  assert.deepEqual(prepared.catalog.tools, tool.catalog.tools);
  assert.deepEqual(prepared.catalog.tools, handoff.catalog.tools);
  assert.notEqual(prepared.catalog.digest, tool.catalog.digest);
  // Existing preset checkpoint identities for this configuration, before extracting the call API.
  assert.equal(tool.catalog.digest, '079ac1ef39087f7a37dba84da7313069dba16434e277cbb970362de152c78738');
  assert.equal(handoff.catalog.digest, 'bf0cc87d866f31c482ab5c90d50a81239d760df04155aeb5588a34bce0d6e83f');
  for (const item of [valid, { ...valid, arguments: { encoding: 'json-value', value: { key: 'hello' } } }]) {
    const checked = tool.checkToolCall(item);
    assert.equal(checked.entry.registration.node, lookup.node);
    assert.deepEqual(prepared.checkToolCall(item), { kind: 'accepted', name: checked.entry.name, input: checked.input });
  }
  for (const item of [invalid, call('b', 'secret_name', {}), call('b', 'lookup', '{secret'), call('b', 'lookup', { secret_field: 'secret_value' })]) {
    const checked = prepared.checkToolCall(item);
    assert.equal(checked.kind, 'rejected');
    assert.deepEqual(checked, tool.checkToolCall(item));
    const feedback = checked.result.content[0].text;
    assert.doesNotMatch(feedback, /secret/);
    assert.equal(JSON.parse(feedback).executed, false);
  }
});

test('call preparation rejects malformed declarations and does not read accessors', () => {
  let reads = 0;
  const getter = {
    get input() {
      reads++;
      return z.string();
    },
    description: 'Lookup',
  };
  const lookup = { description: 'Lookup', input: z.strictObject({ key: z.string() }) };
  for (const options of [
    { tools: { lookup } },
    { tools: {}, policyVersion },
    { tools: { lookup: getter }, policyVersion },
    { tools: { 'bad name': lookup }, policyVersion },
    { tools: { lookup }, policyVersion, afterTools: 'return' },
    {
      get tools() {
        reads++;
        return { lookup };
      },
      policyVersion,
    },
  ]) {
    assert.throws(() => prepareToolCalls(options));
  }
  assert.equal(reads, 0);
  const native = prepareToolCalls({ tools: { 'read-note': lookup }, policyVersion });
  assert.equal(native.checkToolCall({ ...valid, name: 'read-note' }).kind, 'accepted');
  assert.throws(() => new Tool({ tools: { 'read-note': member('note', () => {}) }, policyVersion }), /member name/);
});

test('schema failures propagate and preflight cannot silently alter arguments', () => {
  const prepare = (schema) => prepareToolCalls({ policyVersion, tools: { lookup: { description: 'Lookup', input: schema } } });
  const strips = prepare(z.object({ key: z.string() }));
  assert.throws(() => strips.checkToolCall(call('a', 'lookup', { key: 'hello', extra: 'unused' })), /preserve/);
  const fault = new Error('broken schema');
  const broken = prepare(
    z.strictObject({ key: z.string() }).refine(() => {
      throw fault;
    }),
  );
  assert.throws(
    () => broken.checkToolCall(valid),
    (error) => error === fault,
  );
});

test('the public feedback bound includes UTF-8, the call identity and either kind of feedback', () => {
  const prepared = prepareToolCalls({ tools: { lookup: member('lookup', () => assert.fail()) }, policyVersion });
  for (const feedback of [result('你好'), prepared.checkToolCall(invalid).result]) {
    const toolCallId = 'original';
    const maxFeedbackBytes = Buffer.byteLength(JSON.stringify({ toolCallId, ...feedback }));
    assert.equal(assertToolFeedbackBytes(toolCallId, feedback, { maxFeedbackBytes }), feedback);
    assert.throws(
      () => assertToolFeedbackBytes(toolCallId + 'x', feedback, { maxFeedbackBytes }),
      (error) => error instanceof ToolBudgetError && error.code === 'TOOL_FEEDBACK_LIMIT' && error.bytes === maxFeedbackBytes + 1,
    );
    assert.throws(() => assertToolFeedbackBytes(toolCallId, feedback, { maxFeedbackBytes: NaN }), RangeError);
  }
});
