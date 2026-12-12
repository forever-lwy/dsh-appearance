import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildTimeline, nativePosition, stepTimeline } from '../lib/client/native-timeline.js'

const thought = text => ({ kind: 'reasoning', text })
const reply = text => ({ kind: 'text', text })
const toolCall = { kind: 'tool-call', callId: 'dsh', name: 'read', argsRaw: '{}' }
const image = { kind: 'image', attachment: { name: 'sample.png' } }
const notice = (seq, block, offset, order = seq) => ({
  kind: 'context', key: 'n' + seq,
  data: { seq, source: { kind: 'agy-native-tool', form: 'notice', position: { block, offset, order } } },
})
const rows = parts => parts.map(part => part.kind === 'tool' ? part.node.key : part.blocks)

test('parallel calls split one thought by first appearance, then by sequence on an exact tie', () => {
  const blocks = Object.freeze([Object.freeze(thought('查目录看结果再判断'))])
  const notices = Object.freeze([notice(8, 0, 6, 3), notice(7, 0, 3, 0), notice(5, 0, 3, 1), notice(6, 0, 3, 0)])
  const before = structuredClone({ blocks, notices })
  const timeline = buildTimeline(blocks, notices)
  assert.deepEqual(rows(timeline.reasoning), [
    [thought('查目录')], 'n6', 'n7', 'n5', [thought('看结果')], 'n8', [thought('再判断')],
  ])
  assert.deepEqual(timeline.response, [])
  assert.deepEqual(timeline.placed, new Set(notices.map(n => n.key)))
  assert.equal(timeline.reasoning[1].node, notices[3])
  assert.deepEqual(timeline.reasoning.filter(part => part.last || part.streaming), [timeline.reasoning.at(-1)])
  assert.equal(timeline.reasoning.at(-1).streaming, true)
  assert.deepEqual({ blocks, notices }, before)
})

test('tools at the start, adjacent block boundaries and step end produce no empty message rows', () => {
  const blocks = [thought('plan'), reply('answer')]
  const notices = [notice(4, 2, 0), notice(3, 1, 0), notice(2, 0, 4), notice(1, 0, 0)]
  const { reasoning, response } = buildTimeline(blocks, notices)
  assert.deepEqual(rows(reasoning), ['n1', [thought('plan')], 'n2'])
  assert.deepEqual(rows(response), ['n3', [reply('answer')], 'n4'])
  assert.equal(response[1].last, true)
  assert.equal(response[1].streaming, false, 'the final tool follows the last text')
})

test('after the first reply, later reasoning and images stay in chronological order in the response', () => {
  const blocks = [thought('plan'), reply('first second'), thought('check'), toolCall, image, reply('done')]
  const { reasoning, response } = buildTimeline(blocks, [notice(7, 4, 0), notice(5, 1, 5), notice(6, 2, 2)])
  assert.deepEqual(rows(reasoning), [[thought('plan')]])
  assert.deepEqual(rows(response), [
    [reply('first')], 'n5', [reply(' second'), thought('ch')], 'n6',
    [thought('eck')], 'n7', [image, reply('done')],
  ])
  assert.equal(response.at(-1).last, true)
  assert.equal(response.at(-1).streaming, true)
})

test('offsets use UTF-16 code units, and a stale offset inside a surrogate pair is left to Chat', () => {
  const blocks = [reply('读📂完毕'), thought('verify')]
  const timeline = buildTimeline(blocks, [notice(2, 0, 2), notice(3, 0, 3)])
  assert.deepEqual(timeline.reasoning, [])
  assert.deepEqual(rows(timeline.response), [[reply('读📂')], 'n3', [reply('完毕'), thought('verify')]])
  assert.deepEqual([...timeline.placed], ['n3'])
})

test('legacy, unrelated, malformed and out-of-range notices never displace original rows', () => {
  const blocks = [reply('ok'), image, toolCall]
  const unrelated = notice(1, 0, 0)
  unrelated.data.source.kind = 'agent-instructions'
  const legacy = notice(2, 0, 0)
  delete legacy.data.source.position
  const malformed = [unrelated, legacy, notice(3, -1, 0), notice(4, 0, '1'), notice(5, 0, 1.5),
    notice(6, 0, 0, Number.MAX_SAFE_INTEGER + 1)]
  for (const node of malformed) assert.equal(nativePosition(node), undefined)
  const invalid = [...malformed, notice(7, 0, 3), notice(8, 1, 1), notice(9, 2, 1), notice(10, 4, 0)]
  assert.equal(buildTimeline(blocks, invalid), undefined)
  const valid = notice(11, 0, 0)
  assert.deepEqual([...buildTimeline(blocks, [...invalid, valid]).placed], [valid.key])
  for (const empty of [[], [toolCall], [thought(' '), reply('\n')]]) {
    assert.equal(buildTimeline(empty, [valid]), undefined)
  }
})

test('step projection shares one snapshot, rechecks streamed blocks and reconstructs persisted positions', () => {
  const assistant = text => ({ kind: 'assistant-step', key: 'a', data: { blocks: [thought(text)] } })
  const nodes = new Map([assistant('A'), notice(1, 0, 2), { ...notice(2, 0, 1), visibility: 'hidden' }]
    .map(node => [node.key, node]))
  let keys = [...nodes.keys()]
  const locations = { getStep: (turn, step) => turn === 5 && step === 2 ? keys : [] }
  const snapshot = { nodes, locations }
  const read = () => stepTimeline(snapshot, 5, 2)
  assert.equal(stepTimeline(snapshot, 5, 3), undefined)
  assert.equal(read(), undefined, 'the text covering offset 2 is still in flight')
  nodes.set('a', assistant('AB'))
  const first = read()
  assert.equal(read(), first)
  assert.deepEqual(rows(first.reasoning), [[thought('AB')], 'n1'])
  assert.deepEqual([...first.placed], ['n1'])
  nodes.set('a', assistant('ABC'))
  const next = read()
  assert.deepEqual(rows(next.reasoning), [[thought('AB')], 'n1', [thought('C')]])
  assert.equal(next.reasoning[0].key, first.reasoning[0].key)
  assert.equal(first.reasoning[0].streaming, false)
  assert.equal(next.reasoning.at(-1).streaming, true)
  keys = [...keys]
  const replay = stepTimeline({ nodes: structuredClone(nodes), locations }, 5, 2)
  assert.notEqual(replay, next)
  assert.deepEqual(replay, next)
})
