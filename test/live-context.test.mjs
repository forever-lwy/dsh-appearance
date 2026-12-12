// Exercise the shipped appearance client through rc.5's real keyed slots.
// The miniature Chat owns its row order just as it would while streaming.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { act, cordis, dom, loaded, loadBrowserModule, React, renderer } from './harness.mjs'

const h = React.createElement
const slot = 'conversation.chat.node'
const storageKey = 'dsh-appearance:prefs:v1'

function observable(value) {
  const listeners = new Set()
  return {
    getSnapshot: () => value,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    set(next) { value = next; for (const notify of [...listeners]) notify() },
  }
}

function chatFixture() {
  const control = { turn: 1, controlAnchorSeq: 2, answerAnchorSeq: null, answerStep: null }
  const contexts = observable([])
  const controls = observable([control])
  const empty = observable([])
  const chat = observable(null)
  const nodeMap = new Map()
  const nodes = {
    get: key => nodeMap.get(key),
    turnDataSource: (turn, kind) => turn !== 1 ? empty : kind === 'context' ? contexts : kind === 'turn-process' ? controls : empty,
  }
  const update = (status, messages, blocks, processOpen = true) => {
    const turn = { turn: 1, status, start: { seq: 1 } }
    const location = { kind: 'turn', turn }
    nodeMap.clear()
    nodeMap.set('process', { kind: 'turn-process', key: 'process', data: control, location })
    for (const data of messages) {
      const key = 'input-' + data.seq
      nodeMap.set(key, { kind: 'context', key, data, location: { kind: 'step', turn, step: { step: 1 } } })
    }
    if (blocks) nodeMap.set('assistant', {
      kind: 'assistant-step', key: 'assistant', location: { kind: 'step', turn, step: { step: 1 } },
      data: { turn: 1, step: 1, status: status === 'open' ? 'running' : 'settled', blocks },
    })
    const order = [...nodeMap.keys()].filter(key => !nodeMap.get(key).data.hidden)
    const step = order.slice(1)
    contexts.set(messages)
    chat.set({ nodes, order, processOpen, locations: { getTurn: () => order, getStep: () => step }, timeline: { turns: new Map([[1, turn]]) } })
  }
  function Shell({ renderSlot }) {
    const snapshot = React.useSyncExternalStore(chat.subscribe, chat.getSnapshot)
    const seat = (key, groupPart) => {
      const node = snapshot.nodes.get(key)
      return h('div', { key: key + (groupPart ?? ''), 'data-chat-flow-kind': node.kind, 'data-chat-turn': '1' },
        renderSlot(slot, { node, groupPart, turnProcess: { foldable: true, open: snapshot.processOpen } }, { entryKey: node.kind }))
    }
    const assistant = snapshot.nodes.get('assistant')
    return h('main', null, seat('process'),
      assistant ? seat('assistant', 'reasoning') : h('div', { 'data-thinking': '' }, 'reasoning'),
      assistant ? seat('assistant', 'response') : h('div', { 'data-response': '' }, 'reply'),
      h('div', { 'data-step-process': '' },
        h('div', { 'data-step-process-body': '' },
          h('div', { 'data-step-process-content': '' }, snapshot.order.slice(1).filter(key => key !== 'assistant').map(key => seat(key))))))
  }
  update('open', [])
  return { chat, Shell, update }
}

test('late injections share one live disclosure above the reply and return to Chat when closed, disabled or unloaded', async () => {
  const { window } = dom
  const saved = localStorage.getItem(storageKey)
  const container = document.createElement('div')
  document.body.append(container)
  const find = selector => container.querySelector(selector)
  const all = selector => [...container.querySelectorAll(selector)]
  const live = () => find('.dsha-live-context')
  const toggle = () => live().querySelector('button[aria-expanded]')
  const originals = () => all('[data-official-context]').map(row => row.textContent)
  const prefs = value => {
    if (value === null) localStorage.removeItem(storageKey)
    else localStorage.setItem(storageKey, value)
    window.dispatchEvent(new window.StorageEvent('storage', { key: storageKey }))
  }
  const ctx = new cordis.Context()
  let unmount
  try {
    await act(async () => prefs(null))
    await ctx.plugin(renderer)
    ctx.provide('layout')
    ctx.set('layout', { panelInfo: observable({ activePanelId: null }), toggleSidebar() {} })
    const bind = ns => key => ns + ':' + key
    ctx.provide('locale')
    ctx.set('locale', { register: () => () => {}, bind })
    ctx.slots.installLocale({ ...observable({ revision: 0 }), bind })
    const { chat, Shell, update } = chatFixture()
    const binding = observable({ key: 'chat-test', ctx, hooks: { chat }, keyedHooks: {}, props: { sessionId: 'chat-test' } })
    ctx.slots.installScope('session', {
      current: binding, bindingSource: () => binding,
      renderArea: (_, { children }) => h(React.Fragment, null, children),
    })
    ctx.slots.register({ name: 'root', children: { [slot]: { kind: 'keyed', scope: 'session' } } }, Shell)
    ctx.slots.register({ name: slot, key: 'context', locale: 'chat' }, React.memo(({ node, t }) =>
      h('span', { 'data-official-context': node.data.seq }, t('label') + ' ' + node.data.content[0].text)))
    ctx.slots.register({ name: slot, key: 'turn-process', locale: 'chat' }, React.memo(({ node, t }) =>
      node.location.turn.status === 'closed' ? h('button', { 'data-official-process': '' }, t('process')) : null))
    const reasoning = 'conversation.chat.reasoning.body'
    const images = 'conversation.chat.message.images'
    const single = { kind: 'single', scope: 'session' }
    ctx.slots.register({ name: slot, key: 'assistant-step', locale: 'chat',
      children: { [reasoning]: single, [images]: single }, inject: id => ({ chatId: id }),
    }, React.memo(({ node, groupPart, renderSlot, chatId }) => {
      assert.equal(chatId, 'chat-test')
      return h('div', { 'data-section': node.data.status }, node.data.blocks
        .filter(block => !groupPart || (block.kind === 'reasoning') === (groupPart === 'reasoning'))
        .map((b, i) => h('div', { key: i }, b.kind === 'reasoning' ? renderSlot(reasoning, { rawText: b.text })
          : b.kind === 'image' ? renderSlot(images, { name: b.attachment.name }) : b.text)))
    }))
    ctx.slots.register({ name: reasoning, priority: 100 }, ({ rawText }) => h('i', null, rawText))
    ctx.slots.register({ name: images, priority: 100 }, ({ name }) => h('b', null, name))

    const id = '@forever-lwy/dsh-appearance'
    if (!loaded[id]) loadBrowserModule(fileURLToPath(new URL('../lib/client.js', import.meta.url)))
    const fiber = ctx.plugin(loaded[id])
    await fiber
    await act(async () => { unmount = ctx.uiRenderer.mount(container) })
    const thinking = find('[data-thinking]')
    const response = find('[data-response]')
    assert.equal(live(), null, 'no empty header')
    const first = { seq: 3, content: [{ type: 'text', text: 'rules' }], source: { kind: 'agent-instructions' } }
    const second = { seq: 4, content: [{ type: 'text', text: 'tool' }], source: { kind: 'agy-native-tool' } }
    const messages = [first, second]
    await act(async () => update('open', [first]))
    assert.equal(all('.dsha-live-context').length, 1)
    assert.ok(find('[data-chat-flow-kind="turn-process"]').contains(live()))
    assert.ok(live().compareDocumentPosition(thinking) & window.Node.DOCUMENT_POSITION_FOLLOWING)
    assert.equal(toggle().getAttribute('aria-expanded'), 'false')
    assert.ok(find('[data-step-process] [data-dsha-context-moved]'))
    await act(async () => toggle().click())
    assert.equal(toggle().getAttribute('aria-expanded'), 'true')
    assert.deepEqual(originals(), ['chat:label rules'])

    await act(async () => update('open', messages))
    assert.equal(all('.dsha-live-context').length, 1)
    assert.equal(all('[data-dsha-context-moved]').length, 2)
    assert.equal(toggle().getAttribute('aria-expanded'), 'true')
    assert.deepEqual(originals(), ['chat:label rules', 'chat:label tool'])
    assert.equal(live().querySelectorAll('[data-official-context]').length, 2)
    assert.equal(find('[data-thinking]'), thinking)
    assert.equal(find('[data-response]'), response)
    assert.ok(thinking.compareDocumentPosition(response) & window.Node.DOCUMENT_POSITION_FOLLOWING)

    const hidden = { ...first, seq: 5, hidden: true }
    await act(async () => update('open', [...messages, hidden]))
    assert.equal(find('.dsha-live-count').textContent, '2', 'only visible context contributes')
    assert.deepEqual(originals(), ['chat:label rules', 'chat:label tool'])

    const assertRestored = () => {
      assert.equal(find('.dsha-live-context, [data-dsha-context-moved]'), null)
      assert.equal(all('[data-step-process] [data-official-context]').length, 2)
      assert.deepEqual(originals(), ['chat:label rules', 'chat:label tool'])
    }
    await act(async () => update('closed', messages))
    assertRestored()
    assert.equal(find('[data-official-process]').textContent, 'chat:process')
    await act(async () => update('open', messages))
    assert.ok(live())
    await act(async () => prefs(JSON.stringify({ liveContext: false })))
    assertRestored()
    await act(async () => prefs(null))
    assert.ok(live())
    let release
    await act(async () => {
      release = ctx.slots.register({ name: slot, key: 'context', priority: -5 }, () => h('div', { 'data-custom': '' }))
    })
    assert.equal(live(), null, 'a custom renderer takes both shadows out of service')
    assert.equal(all('[data-custom]').length, 2)
    await act(async () => { release() })
    assert.ok(live(), 'when Chat owns both keys again the disclosure comes back')
    const located = { ...second, source: { ...second.source, position: { block: 0, offset: 3, order: 0 } } }
    const blocks = [{ kind: 'reasoning', text: 'onetwo' }, { kind: 'text', text: 'answer' },
      { kind: 'image', attachment: { name: 'photo' } }]
    await act(async () => update('open', [first, located], blocks))
    const pieces = () => all('[data-section], [data-dsha-native-tool]').map(n => n.textContent)
    assert.deepEqual(pieces(), ['one', 'chat:label tool', 'two', 'answerphoto'])
    assert.equal(find('.dsha-live-count').textContent, '1')
    assert.equal(all('[data-section="running"]').length, 1)
    assert.deepEqual(originals(), ['chat:label tool'])
    await act(async () => update('closed', [first, located], blocks, false))
    assert.equal(all('[data-dsha-native-tool]').length, 0, 'closed process does not leak into the reply')
    await act(async () => update('closed', [first, located], blocks, true))
    assert.deepEqual(pieces(), ['one', 'chat:label tool', 'two', 'answerphoto'])
    assert.equal(all('[data-section="running"]').length, 0)
    await act(async () => update('open', messages))
    await act(async () => { await fiber.dispose() })
    assertRestored()
    assert.equal(ctx.slots.entries(slot).length, 3)
  } finally {
    await act(async () => { unmount?.(); await ctx.fiber.dispose(); prefs(saved) })
    container.remove()
  }
})
