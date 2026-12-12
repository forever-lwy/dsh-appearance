import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SlotCore } from '@deepseek-ai/dsh-client-ui-slots'
import { assistantChildren, assistantRenderSlot, mirrorAssistantSlots } from '../lib/client/assistant-slots.js'

const reasoning = 'conversation.chat.reasoning.body'
const images = 'conversation.chat.message.images'
const mirrorKey = assistantRenderSlot(key => key)
const body = mirrorKey(reasoning)
const gallery = mirrorKey(images)
const single = { kind: 'single', scope: 'session' }
const flush = () => new Promise(resolve => queueMicrotask(resolve))
const empty = () => null

function setup() {
  const slots = new SlotCore()
  const node = { name: 'conversation.chat.node', key: 'assistant-step' }
  slots.register({ name: 'root', children: { [node.name]: { kind: 'keyed', scope: 'session' } } }, empty)
  const declareChat = () => slots.register({ ...node, children: { [reasoning]: single, [images]: single } }, empty)
  const removeMirror = slots.register({ ...node, priority: -1, children: assistantChildren }, empty)
  return { slots, declareChat, removeMirror }
}

test('assistant dispatch maps only the two Chat children and preserves owner, options and binding identity', () => {
  assert.notEqual(body, reasoning)
  assert.notEqual(gallery, images)
  assert.notEqual(body, gallery)
  assert.deepEqual(assistantChildren, { [body]: single, [gallery]: single })
  const dispatch = (...args) => args
  const render = assistantRenderSlot(dispatch)
  assert.equal(assistantRenderSlot(dispatch), render)
  const owner = { images: [], loadImage: empty }
  const options = { fallback: 'no images' }
  const result = render(images, owner, options)
  assert.equal(result[0], gallery)
  assert.equal(result[1], owner)
  assert.equal(result[2], options)
  assert.deepEqual(render(reasoning, { rawText: 'a' }), [body, { rawText: 'a' }])
  assert.equal(mirrorKey('another.slot'), 'another.slot')
})

test('assistant child mirrors retain all priorities, injection, locale and store without changing Chat', async () => {
  const { slots, declareChat } = setup()
  declareChat()
  const stock = () => null
  slots.register({ name: reasoning, priority: 100 }, stock)
  const original = slots.entries(reasoning)
  const stop = mirrorAssistantSlots(slots)
  const copy = slots.entries(body)[0]
  assert.equal(slots.entries(reasoning), original)
  assert.equal(copy.component, stock)
  assert.equal(copy.options.priority, 100)
  assert.deepEqual(slots.entries(gallery), [])

  const custom = () => null
  const inject = sessionId => ({ sessionId })
  const store = {}
  const release = slots.register({ name: reasoning, priority: -5, inject, store, locale: 'custom', registrant: 'test' }, custom)
  const removeImages = slots.register({ name: images }, custom)
  await flush()
  assert.deepEqual(slots.entries(body).map(entry => entry.options.priority), [-5, 100])
  const winner = slots.entriesOfSlot(body)[0]
  assert.equal(winner.component, custom)
  assert.equal(winner.inject, inject)
  assert.equal(winner.store, store)
  assert.equal(winner.locale, 'custom')
  assert.equal(winner.registrant, 'test')
  assert.equal(slots.entriesOfSlot(gallery)[0].component, custom)
  release()
  removeImages()
  await flush()
  assert.equal(slots.entriesOfSlot(body)[0], copy)
  assert.deepEqual(slots.entries(gallery), [])
  stop()
  stop()
  assert.deepEqual(slots.entries(body), [])
  assert.equal(slots.entriesOfSlot(reasoning)[0].component, stock)
  slots.register({ name: images }, custom)
  await flush()
  assert.deepEqual(slots.entries(gallery), [])
})

test('mirrors follow Chat declaration lifetimes and never redeclare another renderer’s descendants', async () => {
  const { slots, declareChat, removeMirror } = setup()
  const stop = mirrorAssistantSlots(slots)
  const close = declareChat()
  slots.register({ name: reasoning, children: { 'another.child': single } }, empty)
  slots.register({ name: images }, empty)
  await flush()
  assert.deepEqual(slots.entries(body), [])
  assert.equal(slots.entries(gallery).length, 1)
  close()
  await flush()
  assert.deepEqual(slots.entries(gallery), [])
  declareChat()
  slots.register({ name: reasoning }, empty)
  await flush()
  assert.equal(slots.entries(body).length, 1)
  removeMirror()
  stop()
  assert.equal(slots.entries(reasoning).length, 1)
})
