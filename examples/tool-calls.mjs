import assert from 'node:assert/strict';
import { z } from 'zod';
import { prepareToolCalls } from '@weiliang0121/capix-tool/calls';
import { Group, Node, Scene } from '@weiliang0121/capix-structure';
import { Resources, Runner } from '@weiliang0121/capix-runtime';

// 只声明模型可见的内容。目录可以先于节点生成。
const { catalog, checkToolCall } = prepareToolCalls({
  policyVersion: 'list.v1',
  tools: {
    append: { description: 'Append one label.', input: z.strictObject({ label: z.string().min(1) }) },
  },
});
assert.equal(catalog.tools[0].name, 'append');

const labels = [];
const append = new Node({ run: (work) => labels.push(work.input.label) });
const batch = new Group({
  async run(work) {
    const proposals = work.input.map(checkToolCall);
    // 执行策略由 Group 决定。任一提议无效时，整批都不启动。
    const invalid = proposals.find((item) => item.kind === 'rejected');
    if (invalid) return invalid.result;
    for (const proposal of proposals) await work.children[proposal.name].invoke(proposal.input);
    return { status: 'ok' };
  },
}).add({ append });

const runner = new Runner(new Scene(batch), new Resources()).build();
// 模拟已通过模型协议接纳的原生调用。预检不会执行工具，也不会自动发送反馈。
const first = { kind: 'tool-call', id: 'a', name: 'append', arguments: { encoding: 'json-value', value: { label: 'one' } } };
const second = { kind: 'tool-call', id: 'b', name: 'append', arguments: { encoding: 'json-value', value: { label: 2 } } };
const rejected = await runner.run([first, second]);
assert.equal(JSON.parse(rejected.content[0].text).code, 'INVALID_ARGUMENTS');
assert.deepEqual(labels, []);
const corrected = { ...second, arguments: { encoding: 'json-value', value: { label: 'two' } } };
assert.equal((await runner.run([first, corrected])).status, 'ok');
assert.deepEqual(labels, ['one', 'two']);
