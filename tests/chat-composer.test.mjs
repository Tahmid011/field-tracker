import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

// Run the real hook and conversation handlers with synthetic keyboard frames and a delayed outbox.
const tick = () => new Promise(resolve => setImmediate(resolve));
const jsx = (type, props) => ({ type, props });
function render(file, name, imports) {
  const slots = [];
  let cursor;
  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = initial;
      return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
    },
    useRef: initial => slots[cursor++] ??= { current: initial },
    useEffect(effect, deps) {
      const i = cursor++, prior = slots[i];
      if (prior && deps.every((d, j) => d === prior.deps[j])) return;
      prior?.stop?.();
      slots[i] = { deps, stop: effect() };
    },
  };
  const { outputText } = ts.transpileModule(readFileSync('src/screens/' + file, 'utf8'), {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const api = {};
  const modules = { react, 'react/jsx-runtime': { jsx, jsxs: jsx }, ...imports };
  new Function('exports', 'require', outputText)(api, id => modules[id]);
  return props => { cursor = 0; return api[name](props); };
}

test('chat consumes only remaining keyboard overlap, tracks changing keyboards and restores navigation', () => {
  const listeners = new Map();
  const Keyboard = {
    metrics: () => undefined,
    addListener(event, fn) { listeners.set(event, fn); return { remove: () => listeners.delete(event) }; },
  };
  const hook = render('useChatKeyboard.ts', 'useChatKeyboard', { 'react-native': { Keyboard } });
  const height = h => hook(true).onLayout({ nativeEvent: { layout: { y: 0, height: h } } });
  const show = screenY => listeners.get('keyboardDidShow')({ endCoordinates: { screenY, height: 800 - screenY - 24 } });
  height(800);
  show(480);
  assert.equal(hook(true).open, true);
  assert.equal(hook(true).overlap, 320);
  height(530);
  assert.equal(hook(true).overlap, 50);
  height(480);
  assert.equal(hook(true).overlap, 0);
  show(420);
  assert.equal(hook(true).overlap, 60);
  listeners.get('keyboardDidHide')();
  height(800);
  assert.equal(hook(true).open, false);
  assert.equal(hook(true).overlap, 0);
  show(480);
  assert.equal(hook(false).overlap, 0);
  assert.equal(listeners.size, 0);
});

function find(node, type, title) {
  if (!node) return;
  if (Array.isArray(node)) {
    for (const child of node) {
      const result = find(child, type, title);
      if (result) return result;
    }
  } else if (node.type === type && (!title || node.props.title === title)) return node.props;
  else return find(node.props?.children, type, title);
}

async function conversation(kind) {
  const ui = { sent: [], picks: [] };
  const hosts = new Proxy({}, { get: (_, key) => key });
  const component = render('ChatConversation.tsx', 'default', {
    'react-native': { View: 'View', Text: 'Text', TextInput: 'Input', FlatList: 'List',
      Alert: { alert: (...args) => { ui.dialog = args; } }, StyleSheet: { create: x => x },
      AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
    '../services/chat': {
      chatLimits: { message: 2000 }, unreadMessages: () => 0, watchPrivateReadPositions() {},
      watchMessages: (_p, _r, _n, receive) => receive([], true), loadPendingMessage: async () => null,
      queueChatMessage: async (_p, _r, text, attachment) => ({ text, attachment, id: 'queued' }),
      sendChatMessage: (_p, room, message) => new Promise((resolve, reject) => {
        ui.sent.push({ kind: room.kind, message, resolve, reject });
      }),
    },
    '../services/chatMedia': { removeLocalChatFile() {}, pickChatPhoto: async (...args) => {
      ui.picks.push(args); return { kind: 'photo', uri: 'file:///preview.jpg' };
    } },
    './ChatControls': hosts, './ChatAttachment': hosts, './ChatVoice': hosts, '../ui/controls': hosts,
    './chatStyles': { chatStyles: {}, chatError: e => e.message }, '../ui/theme': { colors: {}, type: {}, radius: {}, space: {} },
  });
  const profile = { uid: 'me' }, room = { kind, id: 'chat', participants: ['me','peer'], memberUids: ['me'], roles: {} };
  ui.get = (type, title) => find(component({ profile, room, keyboardOpen: true }), type, title);
  ui.get('Input');
  await tick();
  return ui;
}

for (const kind of ['private', 'group']) test(kind + ' keeps multiline input editable through a single send and preserves the next draft', async () => {
  const ui = await conversation(kind);
  const input = ui.get('Input');
  assert.ok(input.multiline && input.scrollEnabled);
  assert.equal(input.submitBehavior, 'newline');
  const list = ui.get('List');
  assert.ok(list.inverted);
  const offsets = [];
  list.ref.current = { scrollToOffset: ({ offset }) => offsets.push(offset) };
  list.onLayout();
  list.onScroll({ nativeEvent: { contentOffset: { y: 170 } } });
  ui.get('List').onLayout();
  assert.deepEqual(offsets, [0]);
  const text = 'পৌঁছেছি\nAt the store';
  input.onChangeText(text);
  const send = ui.get('Tool', 'Send');
  assert.equal(send.disabled, false);
  send.onPress();
  send.onPress();
  input.onChangeText(text + 'Next');
  await tick();
  assert.equal(ui.sent.length, 1);
  assert.equal(ui.sent[0].message.text, text);
  assert.equal(ui.sent[0].kind, kind);
  assert.equal(ui.get('Input').value, 'Next');
  assert.ok(ui.get('Input').editable);
  ui.get('Input').onChangeText('Next message');
  ui.sent[0].resolve();
  await tick();
  assert.equal(ui.get('Input').value, 'Next message');
  assert.deepEqual(offsets, [0, 0]);
});

test('group voice recording can be cancelled or previewed and sent with the existing draft', async () => {
  const ui = await conversation('group');
  ui.get('Input').onChangeText('Voice caption');
  ui.get('Tool', 'Voice').onPress();
  ui.get('VoiceRecorder').onClose();
  assert.equal(ui.get('Input').value, 'Voice caption');
  ui.get('Tool', 'Voice').onPress();
  const recording = { kind: 'voice', uri: 'file:///clip.m4a', durationMs: 3400 };
  ui.get('VoiceRecorder').onReady(recording);
  assert.equal(ui.get('AttachmentPreview').attachment, recording);
  ui.get('Tool', 'Send').onPress();
  await tick();
  assert.equal(ui.sent[0].message.text, 'Voice caption');
  assert.equal(ui.sent[0].message.attachment, recording);
  ui.sent[0].resolve();
  await tick();
  assert.equal(ui.get('Input').value, '');
});

test('photo dialog has only the title and three actions, preview and retry preserve the queued photo', async () => {
  const ui = await conversation('private');
  ui.get('Input').onChangeText('Caption');
  ui.get('Tool', 'Photo').onPress();
  const [title, body, actions] = ui.dialog;
  assert.equal(title, 'Attach a photo');
  assert.equal(body, undefined);
  assert.deepEqual(actions.map(a => a.text), ['Crop from gallery', 'Camera', 'Gallery']);
  for (const action of actions) { action.onPress(); await tick(); }
  assert.deepEqual(ui.picks, [[false,true], [true,false], [false,false]]);
  const preview = ui.get('AttachmentPreview').attachment;
  assert.equal(ui.get('Input').value, 'Caption');
  ui.get('Tool', 'Send').onPress();
  await tick();
  assert.equal(ui.sent[0].message.attachment, preview);
  ui.get('Input').onChangeText('Next');
  ui.sent[0].reject(new Error('Offline'));
  await tick();
  ui.get('Tool', 'Retry send').onPress();
  assert.equal(ui.sent[1].message, ui.sent[0].message);
  ui.sent[1].resolve();
  await tick();
  assert.equal(ui.get('Input').value, 'Next');
});
