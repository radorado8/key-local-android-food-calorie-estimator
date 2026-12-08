const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const babel = require('@babel/core');

function loader(mocks = {}, globals = {}) {
  const cache = new Map();
  function load(filename) {
    const file = path.resolve(__dirname, '..', filename);
    if (cache.has(file)) return cache.get(file);
    const exports = {};
    cache.set(file, exports);
    const { code } = babel.transformSync(fs.readFileSync(file, 'utf8'), {
      babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
    });
    vm.runInNewContext(code, {
      exports, console: { log() {}, warn() {}, error() {} }, setTimeout, setInterval: () => 1, clearInterval: () => {}, ...globals,
      require: id => {
        if (id in mocks) return mocks[id];
        if (id.startsWith('.')) return load(path.resolve(path.dirname(file), id + '.js'));
        throw new Error('Unmocked import: ' + id);
      },
    }, { filename: file });
    return exports;
  }
  return load;
}

function keyStore() {
  const ordinary = new Map([['settings.v1', '{"aiModel":"custom-gemini"}'], ['meals', 'history-untouched']]);
  const secure = new Map();
  let failIndex = false, failSecret = false;
  const mocks = {
    'react-native': { Platform: { OS: 'android' } },
    'expo-file-system/legacy': { documentDirectory: 'file:///data/user/0/app/files/' },
    '@react-native-async-storage/async-storage': {
      getItem: async key => ordinary.get(key) || null,
      setItem: async (key, value) => { if (failIndex) throw new Error('Disk full'); ordinary.set(key, value); },
      removeItem: async key => { ordinary.delete(key); },
    },
    'expo-secure-store': {
      getItemAsync: async key => secure.get(key) || null,
      setItemAsync: async (key, value) => { if (failSecret) throw new Error('Keychain unavailable'); secure.set(key, value); },
      deleteItemAsync: async key => { secure.delete(key); },
    },
  };
  return { ordinary, secure, reload: () => loader(mocks)('src/utils/apiKeys.js'),
    failIndex: value => { failIndex = value; }, failSecret: value => { failSecret = value; } };
}

test('iOS simulator stores keys without calling unavailable Keychain', async () => {
  const values = new Map();
  const api = loader({
    'react-native': { Platform: { OS: 'ios' } },
    'expo-file-system/legacy': { documentDirectory: 'file:///Users/test/Library/Developer/CoreSimulator/Devices/123/data/Containers/Data/Application/456/Documents/' },
    '@react-native-async-storage/async-storage': {
      getItem: async key => values.get(key) || null,
      setItem: async (key, value) => { values.set(key, value); },
      removeItem: async key => { values.delete(key); },
    },
    'expo-secure-store': {
      getItemAsync: async () => { throw new Error('A required entitlement is not present'); },
      setItemAsync: async () => { throw new Error('A required entitlement is not present'); },
      deleteItemAsync: async () => { throw new Error('A required entitlement is not present'); },
    },
  })('src/utils/apiKeys.js');
  assert.deepEqual(Array.from((await api.listApiKeys()).keys), []);
  const index = await api.saveApiKey({ provider: 'gemini', name: 'Test', secret: 'sim-secret' });
  assert.equal(await api.getActiveApiKey('gemini'), 'sim-secret');
  await api.deleteApiKey(index.active.gemini);
  assert.equal(await api.getActiveApiKey('gemini'), null);
});

test('legacy Gemini key migrates once, survives restart, and never reappears after deletion', async () => {
  const store = keyStore();
  store.secure.set('gemini_api_key', ' original-secret ');
  const api = store.reload();
  const index = await api.listApiKeys();
  assert.equal(index.keys.length, 1);
  assert.equal(await api.getActiveApiKey('gemini'), 'original-secret');
  assert.equal(await store.reload().getActiveApiKey('gemini'), 'original-secret');
  assert.equal(store.secure.has('gemini_api_key'), false);
  assert.ok(!store.ordinary.get('ai-key-index.v1').includes('original-secret'));
  await api.deleteApiKey(index.keys[0].id);
  assert.equal(await store.reload().getActiveApiKey('gemini'), null);
  assert.equal(store.ordinary.get('meals'), 'history-untouched');
  assert.equal(store.ordinary.get('settings.v1'), '{"aiModel":"custom-gemini"}');
});

test('failed migration preserves original key and retries safely', async () => {
  const store = keyStore();
  store.secure.set('gemini_api_key', 'original-secret');
  store.failIndex(true);
  await assert.rejects(store.reload().listApiKeys(), /Disk full/);
  assert.equal(store.secure.get('gemini_api_key'), 'original-secret');
  store.failIndex(false);
  const api = store.reload();
  assert.equal((await api.listApiKeys()).keys.length, 1);
  assert.equal(await api.getActiveApiKey('gemini'), 'original-secret');
});

test('multiple keys remain isolated by provider, activation and deletion persist', async () => {
  const store = keyStore(), api = store.reload();
  await Promise.all([
    api.saveApiKey({ provider: 'gemini', name: 'Personal', secret: 'gemini-one' }),
    api.saveApiKey({ provider: 'openai', name: 'Personal', secret: 'openai-one' }),
    api.saveApiKey({ provider: 'openai', name: 'Work', secret: 'openai-two' }),
    api.saveApiKey({ provider: 'claude', name: 'Personal', secret: 'claude-one' }),
  ]);
  let index = await api.listApiKeys();
  assert.equal(index.keys.length, 4);
  assert.equal(await api.getActiveApiKey('openai'), 'openai-one');
  const work = index.keys.find(key => key.name === 'Work');
  await assert.rejects(api.activateApiKey('claude', work.id));
  await api.activateApiKey('openai', work.id);
  assert.equal(await store.reload().getActiveApiKey('openai'), 'openai-two');
  await api.deleteApiKey(work.id);
  assert.equal(await api.getActiveApiKey('openai'), 'openai-one');
  assert.equal(await api.getActiveApiKey('gemini'), 'gemini-one');
  assert.equal(await api.getActiveApiKey('claude'), 'claude-one');
});

test('editing a name keeps the secret, failed replacement preserves the selected key', async () => {
  const store = keyStore(), api = store.reload();
  let index = await api.saveApiKey({ provider: 'openai', name: 'Old name', secret: 'original-secret' });
  index = await api.saveApiKey({ provider: 'openai', id: index.active.openai, name: 'New name', secret: '' });
  assert.equal(index.keys[0].name, 'New name');
  assert.equal(await api.getActiveApiKey('openai'), 'original-secret');
  store.failIndex(true);
  await assert.rejects(api.saveApiKey({ provider: 'openai', id: index.active.openai, name: 'Changed', secret: 'replacement-secret' }), /Disk full/);
  store.failIndex(false);
  assert.equal(await api.getActiveApiKey('openai'), 'original-secret');
  assert.equal(store.secure.size, 1);
  store.failSecret(true);
  await assert.rejects(api.saveApiKey({ provider: 'openai', id: index.active.openai, name: 'Changed', secret: 'replacement-secret' }), /Keychain/);
  assert.equal(await api.getActiveApiKey('openai'), 'original-secret');
  await assert.rejects(api.saveApiKey({ provider: 'openai', name: 'Bad', secret: 'two words' }), /invalid_api_key/);
});

const food = { error: null, name: 'Jablko', calories: 52, protein: 0.3, carbs: 14, fat: 0.2, weight_g: 100, confidence: 0.9 };
const response = (provider, result = food) => provider === 'openai'
  ? { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(result) }] }] }
  : provider === 'claude' ? { stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'food_analysis', input: result }] }
  : { candidates: [{ content: { parts: [{ text: JSON.stringify(result) }] } }] };

function apiClient(replies, options = {}) {
  const calls = [], keyRequests = [];
  const load = loader({
    'expo-file-system': { File: class {
      constructor(uri) { this.uri = uri; this.name = uri.split('/').pop(); this.type = 'audio/mp4'; }
      async bytes() { return new Uint8Array([1, 2, 3]); }
    } },
    'react-native': { Platform: { OS: 'android' } },
    '../utils/apiKeys': { getActiveApiKey: async provider => { keyRequests.push(provider); return options.missing === provider ? null : provider + '-test-secret'; } },
  }, {
    FormData: class { constructor() { this.fields = {}; } append(name, value) { this.fields[name] = value; } },
    fetch: async (url, init) => {
      calls.push({ url, ...init, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body });
      const next = replies.shift();
      if (!next) throw new Error('Unexpected request');
      if (options.onResponse) options.onResponse(calls.length);
      return { ok: !next.httpStatus, status: next.httpStatus || 200, json: async () => next, text: async () => JSON.stringify(next) };
    },
  });
  return { analyze: load('src/api/providers.js').analyzeWithProvider, friendly: load('src/api/backend.js').getFriendlyError, calls, keyRequests };
}

for (const provider of ['gemini', 'openai', 'claude']) {
  for (const mode of ['text', 'image']) {
    test(`${provider}: ${mode} uses only its active key, preserves language and nutrition`, async () => {
      const client = apiClient([response(provider)]);
      const result = await client.analyze({ aiProvider: provider, language: 'sk', ...(mode === 'image' ? { base64Data: 'IMAGE', mimeType: 'image/jpeg', weightG: 100 } : { text: 'jablko' }) });
      assert.equal(result.name, 'Jablko');
      assert.equal(result.calories, 52);
      assert.deepEqual(client.keyRequests, [provider]);
      const request = client.calls[0];
      assert.ok(!request.url.includes('test-secret'));
      assert.ok(!JSON.stringify(request.body).includes('test-secret'));
      assert.ok(Object.values(request.headers).some(value => value.includes(provider + '-test-secret')));
      if (provider === 'openai') {
        assert.equal(request.body.store, false);
        assert.equal(request.body.text.format.strict, true);
        assert.ok(request.body.input[0].content[0].text.includes('Slovak'));
        if (mode === 'image') assert.equal(request.body.input[0].content[1].image_url, 'data:image/jpeg;base64,IMAGE');
      } else if (provider === 'claude') {
        assert.equal(request.headers['anthropic-version'], '2023-06-01');
        if (mode === 'image') assert.equal(request.body.messages[0].content[0].source.data, 'IMAGE');
      }
    });
  }
}

test('OpenAI voice analyzes the transcript without stale typed food context', async () => {
  const client = apiClient([{ text: 'jablko' }, response('openai')]);
  await client.analyze({ aiProvider: 'openai', language: 'sk', audioUri: 'file:///recording.m4a', audioMimeType: 'audio/mp4', text: '100 g' });
  assert.equal(client.calls.length, 2);
  assert.equal(client.calls[0].body.fields.file.uri, 'file:///recording.m4a');
  assert.equal(client.calls[0].body.fields.file.type, 'audio/mp4');
  assert.equal(client.calls[0].headers['Content-Type'], undefined);
  assert.equal(client.calls[0].body.fields.language, 'sk');
  const prompt = client.calls[1].body.input[0].content[0].text;
  assert.ok(prompt.includes('jablko'));
  assert.ok(!prompt.includes('100 g'));
});

test('Gemini voice transcribes before analysis and never forwards old typed text', async () => {
  const transcript = { candidates: [{ content: { parts: [{ text: JSON.stringify({ has_speech: true, transcript: 'jablko' }) }] } }] };
  const client = apiClient([transcript, response('gemini')]);
  await client.analyze({ audioBase64: 'AUDIO', audioMimeType: 'audio/mp4', text: 'staré jedlo' });
  assert.equal(client.calls.length, 2);
  assert.equal(client.calls[0].body.contents[0].parts[1].inline_data.data, 'AUDIO');
  assert.equal(client.calls[0].body.contents[0].parts[1].inline_data.mime_type, 'audio/mp4');
  const analysisRequest = JSON.stringify(client.calls[1].body);
  assert.ok(analysisRequest.includes('jablko'));
  assert.ok(!analysisRequest.includes('AUDIO'));
  assert.ok(!analysisRequest.includes('staré jedlo'));
});

test('Gemini voice stops before nutrition analysis when no intelligible speech is detected', async () => {
  const noSpeech = { candidates: [{ content: { parts: [{ text: JSON.stringify({ has_speech: false, transcript: '' }) }] } }] };
  const client = apiClient([noSpeech]);
  await assert.rejects(client.analyze({ audioBase64: 'NOISE' }), /empty_transcription/);
  assert.equal(client.calls.length, 1);
});

test('Claude voice sends nothing without explicit transcription configuration', async () => {
  const client = apiClient([]);
  await assert.rejects(client.analyze({ aiProvider: 'claude', audioUri: 'file:///voice.m4a' }), /claude_voice_setup/);
  assert.equal(client.calls.length, 0);
});

test('OpenAI voice sends a multipart file readable by Expo fetch', async () => {
  const client = apiClient([{ text: 'jablko' }, response('openai')]);
  await client.analyze({ aiProvider: 'openai', audioUri: 'file:///voice.m4a', language: 'sk' });
  assert.match(client.calls[0].url, /audio\/transcriptions$/);
  const fields = client.calls[0].body.fields;
  assert.equal(fields.file.name, 'voice.m4a');
  assert.equal(fields.file.type, 'audio/mp4');
  assert.deepEqual(Array.from(await fields.file.bytes()), [1, 2, 3]);
  assert.equal(fields.language, 'sk');
});

for (const transcriber of ['openai', 'gemini']) {
  test(`Claude voice uses only the configured ${transcriber} transcriber, then Claude`, async () => {
    const transcript = transcriber === 'openai' ? { text: 'jablko' } : { candidates: [{ content: { parts: [{ text: JSON.stringify({ has_speech: true, transcript: 'jablko' }) }] } }] };
    const client = apiClient([transcript, response('claude')]);
    await client.analyze({ aiProvider: 'claude', claudeVoiceProvider: transcriber, audioUri: 'file:///voice.m4a', audioBase64: 'AUDIO' });
    assert.deepEqual(client.keyRequests, ['claude', transcriber]);
    assert.equal(client.calls.length, 2);
    assert.ok(client.calls[1].url.includes('anthropic'));
    assert.ok(JSON.stringify(client.calls[1].body).includes('jablko'));
    assert.ok(!JSON.stringify(client.calls[1].body).includes('AUDIO'));
    assert.ok(!JSON.stringify(client.calls[1]).includes(transcriber + '-test-secret'));
  });
}

test('missing keys, failed transcription and cancellation never trigger another provider request', async () => {
  const missing = apiClient([], { missing: 'openai' });
  await assert.rejects(missing.analyze({ aiProvider: 'openai', text: 'jablko' }), error => error.message === 'missing_api_key' && error.provider === 'openai');
  assert.equal(missing.calls.length, 0);
  const silent = apiClient([{ text: '' }]);
  await assert.rejects(silent.analyze({ aiProvider: 'openai', audioUri: 'file:///audio.m4a' }), /empty_transcription/);
  assert.equal(silent.calls.length, 1);
  const controller = new AbortController();
  const cancelled = apiClient([{ text: 'jablko' }], { onResponse: () => controller.abort() });
  await assert.rejects(cancelled.analyze({ aiProvider: 'openai', audioUri: 'file:///audio.m4a', signal: controller.signal }), error => error.name === 'AbortError');
  assert.equal(cancelled.calls.length, 1);
  assert.equal(cancelled.calls[0].signal, controller.signal);
});

test('invalid, incomplete, refused and non-food responses are never accepted as meals', async () => {
  for (const result of [{ ...food, calories: -1 }, { ...food, calories: null }, { ...food, name: '' }, { ...food, confidence: 3 }]) {
    await assert.rejects(apiClient([response('openai', result)]).analyze({ aiProvider: 'openai', text: 'test' }), /Invalid format/);
  }
  await assert.rejects(apiClient([{ ...response('openai'), status: 'incomplete' }]).analyze({ aiProvider: 'openai', text: 'test' }), /Invalid format/);
  await assert.rejects(apiClient([{ status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'No' }] }] }]).analyze({ aiProvider: 'openai', text: 'test' }), /Invalid format/);
  for (const provider of ['openai', 'claude', 'gemini']) {
    await assert.rejects(apiClient([response(provider, { error: 'not_food' })]).analyze({ aiProvider: provider, text: 'rock' }), /not_food/);
  }
});

test('authentication and quota failures expose useful status without provider response bodies', async () => {
  for (const status of [401, 403, 429, 500]) {
    const client = apiClient([{ httpStatus: status, error: { message: 'private-secret-data' } }]);
    await assert.rejects(client.analyze({ aiProvider: 'openai', text: 'jablko' }), error => {
      assert.equal(error.status, status);
      assert.ok(!JSON.stringify(client.friendly(error)).includes('private-secret-data'));
      return true;
    });
    assert.equal(client.calls.length, 1);
  }
});

test('Claude 400 insufficient API credit is distinguished without exposing response data or retrying', async () => {
  const client = apiClient([{ httpStatus: 400, error: { type: 'invalid_request_error',
    message: 'Your credit balance is too low to access the Anthropic API. private-secret-data' } }]);
  await assert.rejects(client.analyze({ aiProvider: 'claude', text: 'apple' }), error => {
    assert.equal(error.reason, 'billing');
    assert.match(client.friendly(error).message, /insufficient credit/);
    assert.ok(!JSON.stringify(error).includes('private-secret-data'));
    assert.ok(!JSON.stringify(client.friendly(error)).includes('private-secret-data'));
    return true;
  });
  assert.equal(client.calls.length, 1);
});

test('other Claude 400 errors are not incorrectly reported as missing credit', async () => {
  for (const message of ['model: unavailable-model', 'thinking: invalid configuration']) {
    const client = apiClient([{ httpStatus: 400, error: { type: 'invalid_request_error', message } }]);
    await assert.rejects(client.analyze({ aiProvider: 'claude', text: 'apple' }), error => {
      assert.notEqual(error.reason, 'billing');
      assert.equal(error.status, 400);
      return true;
    });
    assert.equal(client.calls.length, 1);
  }
});

test('all UI languages include the complete provider settings and error labels', () => {
  const { aiTranslations } = loader()('src/i18n/aiTranslations.js');
  const keys = Object.keys(aiTranslations.en).sort();
  for (const language of ['sk', 'en', 'cs', 'de', 'es', 'fr', 'it', 'pl']) {
    assert.deepEqual(Object.keys(aiTranslations[language]).sort(), keys);
    assert.ok(Object.values(aiTranslations[language]).every(value => typeof value === 'string' && value.trim()));
  }
});

test('settings migration preserves the Gemini model and remembers a separate model per provider across restart', async () => {
  let persisted = JSON.stringify({ aiModel: 'my-old-gemini', dailyGoal: 2500, customModels: [{ id: 'my-old-gemini', label: 'My Gemini', isCustom: true }] });
  async function mount() {
    const states = [], dependencies = [], effects = [];
    let stateCursor = 0, effectCursor = 0;
    const react = {
      createContext: () => ({ Provider: 'Provider' }),
      createElement: (_, props) => props.value,
      useState: initial => { const i = stateCursor++; if (!(i in states)) states[i] = initial; return [states[i], value => { states[i] = typeof value === 'function' ? value(states[i]) : value; }]; },
      useRef: initial => ({ current: initial }),
      useMemo: fn => fn(),
      useEffect: (fn, deps) => {
        const i = effectCursor++;
        if (!dependencies[i] || deps.some((dep, j) => dep !== dependencies[i][j])) { dependencies[i] = deps; effects.push(fn); }
      },
    };
    const { SettingsProvider } = loader({
      react,
      'react-native': { Platform: { OS: 'web' }, AppState: { addEventListener: () => ({ remove() {} }) }, useColorScheme: () => 'light' },
      '../api/healthConnect': { getHistoricalBurnedCalories: async () => ({}), getCalorieExpenditure: async () => ({}) },
      'expo-localization': { getLocales: () => [{ languageCode: 'sk' }] },
      '@react-native-async-storage/async-storage': { getItem: async () => persisted, setItem: async (_, value) => { persisted = value; } },
    })('src/state/SettingsContext.js');
    const render = async () => {
      stateCursor = 0; effectCursor = 0;
      const value = SettingsProvider({ children: null });
      for (const fn of effects.splice(0)) fn();
      await new Promise(resolve => setImmediate(resolve));
      return value;
    };
    await render();
    return { render, value: await render() };
  }
  const app = await mount();
  assert.equal(app.value.aiProvider, 'gemini');
  assert.equal(app.value.aiModel, 'my-old-gemini');
  assert.equal(app.value.dailyGoal, 2500);
  app.value.setAiProvider('openai');
  let value = await app.render();
  assert.equal(value.aiModel, 'gpt-4.1-mini');
  value.setAiModel('gpt-6-luna');
  value = await app.render();
  value.setReasoningLevel('low');
  value = await app.render();
  assert.equal(value.reasoningLevel, 'low');
  value.setAiModel('gpt-4.1');
  value = await app.render();
  assert.equal(value.reasoningLevel, 'default');
  value = await app.render();
  value.setAiProvider('claude');
  value = await app.render();
  assert.equal(value.aiModel, 'claude-haiku-4-5');
  value.setAiModel('claude-sonnet-4-6');
  value.setClaudeVoiceProvider('openai');
  value = await app.render();
  const restarted = await mount();
  assert.equal(restarted.value.aiProvider, 'claude');
  assert.equal(restarted.value.aiModel, 'claude-sonnet-4-6');
  assert.equal(restarted.value.claudeVoiceProvider, 'openai');
  restarted.value.setAiProvider('gemini');
  value = await restarted.render();
  assert.equal(value.aiModel, 'my-old-gemini');
  assert.equal(value.customModels[0].id, 'my-old-gemini');
  value.setAiProvider('openai');
  value = await restarted.render();
  assert.equal(value.aiModel, 'gpt-4.1');
  value.setAiModel('gpt-6-luna');
  value = await restarted.render();
  assert.equal(value.reasoningLevel, 'low');
  assert.equal(value.dailyGoal, 2500);
  persisted = JSON.stringify({ aiModel: 'gemini-flash-latest', aiProvider: 'gemini' });
  assert.equal((await mount()).value.aiModel, 'gemini-flash-latest');
});

test('reasoning defaults and unknown custom models never send thinking parameters', async () => {
  for (const [provider, model] of [['openai', 'gpt-6-luna'], ['gemini', 'gemini-3-flash-preview'], ['claude', 'claude-sonnet-4-6'], ['openai', 'unknown-model'], ['gemini', 'gemini-3-future'], ['claude', 'claude-haiku-future']]) {
    const client = apiClient([response(provider)]);
    await client.analyze({ aiProvider: provider, aiModel: model, reasoningLevel: model.includes('future') || model === 'unknown-model' ? 'high' : 'default', text: '100 g apple' });
    const body = client.calls[0].body;
    assert.equal(body.reasoning, undefined);
    assert.equal(body.thinking, undefined);
    assert.equal(body.generationConfig?.thinkingConfig, undefined);
  }
});

test('reasoning applies to text and photos using provider-specific supported settings', async () => {
  for (const mode of ['text', 'image']) {
    for (const [provider, model] of [['openai', 'gpt-6-luna'], ['openai', 'gpt-6.1-sol'], ['gemini', 'gemini-3-flash-preview'], ['claude', 'claude-sonnet-4-6'], ['claude', 'claude-haiku-4-5']]) {
      const client = apiClient([response(provider)]);
      await client.analyze({ aiProvider: provider, aiModel: model, reasoningLevel: 'high', ...(mode === 'text' ? { text: 'apple' } : { base64Data: 'IMAGE' }) });
      const body = client.calls[0].body;
      if (provider === 'openai') assert.equal(body.reasoning.effort, 'high');
      if (provider === 'gemini') {
        assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, 'high');
        for (const key of ['temperature', 'topP', 'topK', 'top_p', 'top_k']) assert.ok(!(key in body.generationConfig));
        assert.ok(!('thinkingBudget' in body.generationConfig.thinkingConfig));
      }
      if (model === 'claude-sonnet-4-6') { assert.equal(body.thinking.type, 'adaptive'); assert.equal(body.output_config.effort, 'high'); }
      if (model === 'claude-haiku-4-5') { assert.equal(body.thinking.budget_tokens, 8192); assert.ok(body.max_tokens > 8192); assert.equal(body.tool_choice.type, 'auto'); }
    }
  }
});

test('model capability constraints reject unsupported effort and removed Gemini models', () => {
  const load = loader();
  const { reasoningLevels, reasoningConfig } = load('src/config/reasoning.js');
  assert.ok(!reasoningLevels('openai', 'gpt-6.1-sol').includes('none'));
  assert.equal(JSON.stringify(reasoningConfig('openai', 'gpt-6.1-sol', 'none')), '{}');
  assert.equal(reasoningLevels('openai', 'gpt-4.1-mini').length, 1);
  assert.equal(reasoningLevels('gemini', 'gemini-2.5-flash').length, 1);
  assert.ok(load('src/config/aiModels.js').MODEL_CATALOG.every(m => !m.id.startsWith('gemini-2.5')));
});

test('Claude manual thinking accepts final JSON text while excluding thought blocks', async () => {
  const client = apiClient([{ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: 'private reasoning' }, { type: 'text', text: JSON.stringify(food) }] }]);
  assert.equal((await client.analyze({ aiProvider: 'claude', aiModel: 'claude-haiku-4-5', reasoningLevel: 'low', text: 'apple' })).calories, 52);
});

for (const provider of ['gemini', 'openai', 'claude']) {
  test(`${provider}: four complementary photos and description produce one analysis`, async () => {
    const client = apiClient([response(provider)]);
    const images = Array.from({ length: 4 }, (_, i) => ({ base64Data: `PHOTO${i}`, mimeType: 'image/jpeg' }));
    await client.analyze({ aiProvider: provider, images, text: 'I ate half the package', weightG: 150, language: 'sk' });
    assert.equal(client.calls.length, 1);
    const body = client.calls[0].body;
    const parts = provider === 'gemini' ? body.contents[0].parts : provider === 'openai' ? body.input[0].content : body.messages[0].content;
    const photos = parts.filter(part => part.inline_data || part.type === 'image' || part.type === 'input_image');
    assert.equal(photos.length, 4);
    const prompt = parts.find(part => part.type === 'text' || part.type === 'input_text' || part.text)?.text;
    assert.match(prompt, /half the package/);
    assert.match(prompt, /must not be counted as multiple portions/);
    assert.match(prompt, /150/);
    for (let i = 0; i < 4; i++) assert.ok(JSON.stringify(photos[i]).includes(`PHOTO${i}`));
  });
}

test('photo count and invalid photo validation happens before retrieving keys or sending requests', async () => {
  const client = apiClient([]);
  for (const images of [Array.from({ length: 5 }, () => ({ base64Data: 'PHOTO' })), [{ mimeType: 'image/jpeg' }], 'invalid']) {
    await assert.rejects(client.analyze({ aiProvider: 'openai', images }), /invalid_analysis_photos/);
  }
  assert.equal(client.calls.length, 0);
  assert.equal(client.keyRequests.length, 0);
});

for (const provider of ['gemini', 'openai', 'claude']) {
  test(`${provider}: favorite photo requests only weight and scales saved nutrition locally`, async () => {
    const estimate = { error: null, weight_g: 250, confidence: 0.8 };
    const reply = response(provider, estimate);
    if (provider === 'claude') reply.content[0].name = 'portion_weight';
    const client = apiClient([reply]);
    const reference = { name: 'Saved food', calories: 200, protein: 10, carbs: 20, fat: 5, weight_g: 100 };
    const result = await client.analyze({ aiProvider: provider, images: [{ base64Data: 'PHOTO' }], weightReference: reference });
    assert.equal(result.name, reference.name);
    assert.equal(result.weight_g, 250);
    assert.equal(result.calories, 500);
    assert.equal(result.protein, 25);
    assert.equal(result.carbs, 50);
    assert.equal(result.fat, 12.5);
    assert.equal(reference.weight_g, 100);
    assert.equal(client.calls.length, 1);
    const body = client.calls[0].body;
    const schema = provider === 'openai' ? body.text.format.schema : provider === 'gemini' ? body.generationConfig.responseJsonSchema : body.tools[0].input_schema;
    assert.deepEqual(Array.from(schema.required), ['error', 'weight_g', 'confidence']);
    assert.ok(!JSON.stringify(body).includes('"calories":200'));
  });
}

test('weight estimation rejects missing baseline, zero weight and non-food without changing saved food', async () => {
  const { parseWeightResult, scaleFavoriteByWeight } = loader()('src/api/weightAnalysis.js');
  for (const weight_g of [0, -1, NaN, '100']) assert.throws(() => parseWeightResult({ error: null, weight_g, confidence: 0.5 }), /Invalid format/);
  assert.throws(() => parseWeightResult({ error: 'not_food', weight_g: 0, confidence: 0 }), /not_food/);
  assert.throws(() => scaleFavoriteByWeight({ weight_g: 0 }, { weight_g: 100 }), /invalid_reference_weight/);
  const client = apiClient([]);
  await assert.rejects(client.analyze({ aiProvider: 'openai', images: [{ base64Data: 'PHOTO' }], weightReference: { name: 'Food', weight_g: 0 } }), /invalid_reference_weight/);
  assert.equal(client.calls.length, 0);
});

test('analytics periods navigate contiguous local weeks and calendar months including leap years', () => {
  const { analyticsPeriod } = loader()('src/utils/analyticsPeriod.js');
  const now = new Date(2024, 2, 10, 12);
  for (const mode of ['week', 'fortnight', 'month']) {
    const current = analyticsPeriod(mode, 0, now), previous = analyticsPeriod(mode, 1, now);
    const nextDay = new Date(previous.end); nextDay.setDate(nextDay.getDate() + 1);
    assert.equal(nextDay.getTime(), current.start.getTime());
    assert.equal(previous.dates[0].getHours(), 0);
    assert.equal(current.end.getDate(), mode === 'month' ? 31 : 10);
    if (mode === 'month') { assert.equal(previous.dates.length, 29); assert.equal(previous.start.getMonth(), 1); }
    else assert.equal(previous.dates.length, mode === 'week' ? 7 : 14);
  }
});


test('calendar weeks include all seven days and honor the configured week start', () => {
  const { analyticsPeriod } = loader()('src/utils/analyticsPeriod.js');
  const now = new Date(2026, 9, 11, 12);
  const monday = analyticsPeriod('week', 0, now, { rangeMode: 'absolute', weekStart: 'monday' });
  const sunday = analyticsPeriod('week', 0, now, { rangeMode: 'absolute', weekStart: 'sunday' });
  assert.equal(monday.start.getDate(), 5); assert.equal(monday.end.getDate(), 11);
  assert.equal(sunday.start.getDate(), 11); assert.equal(sunday.end.getDate(), 17);
  assert.equal(monday.dates.length, 7); assert.equal(sunday.dates.length, 7);
});

test('calendar fortnight spans two full weeks and previous ranges are contiguous', () => {
  const { analyticsPeriod } = loader()('src/utils/analyticsPeriod.js');
  const options = { rangeMode: 'absolute', weekStart: 'monday' };
  const now = new Date(2026, 0, 1);
  const current = analyticsPeriod('fortnight', 0, now, options);
  const previous = analyticsPeriod('fortnight', 1, now, options);
  assert.equal(current.dates.length, 14); assert.equal(current.start.getDay(), 1); assert.equal(current.end.getDay(), 0);
  const next = new Date(previous.end); next.setDate(next.getDate() + 1);
  assert.equal(next.getTime(), current.start.getTime());
});

test('rolling month and full calendar year include the intended dates', () => {
  const { analyticsPeriod } = loader()('src/utils/analyticsPeriod.js');
  const now = new Date(2024, 2, 10);
  const month = analyticsPeriod('month', 0, now, { rangeMode: 'rolling' });
  const year = analyticsPeriod('year', 0, now, { rangeMode: 'absolute' });
  assert.equal(month.dates.length, 30); assert.equal(month.end.getDate(), 10);
  assert.equal(year.dates.length, 366); assert.equal(year.start.getMonth(), 0); assert.equal(year.end.getMonth(), 11);
});

test('navigation reaches older data without opening ranges entirely before it', () => {
  const { analyticsPeriod, analyticsMaxOffset } = loader()('src/utils/analyticsPeriod.js');
  const now = new Date(2026, 9, 11), earliest = new Date(2026, 9, 4);
  const options = { rangeMode: 'absolute', weekStart: 'monday' };
  const limit = analyticsMaxOffset('week', earliest, now, options);
  assert.equal(limit, 1);
  const last = analyticsPeriod('week', limit, now, options);
  assert.ok(last.start <= earliest && last.end >= earliest);
  assert.equal(analyticsMaxOffset('week', new Date(2026, 9, 5), now, options), 0);
});


test('absolute year navigation reaches previous November and December but stops at the oldest year', () => {
  const { analyticsPeriod, analyticsMaxOffset } = loader()('src/utils/analyticsPeriod.js');
  const now = new Date(2026, 9, 11), earliest = new Date(2025, 10, 15);
  const options = { rangeMode: 'absolute' };
  assert.equal(analyticsMaxOffset('year', earliest, now, options), 1);
  const previous = analyticsPeriod('year', 1, now, options);
  assert.equal(previous.start.getFullYear(), 2025); assert.equal(previous.start.getMonth(), 0);
  assert.equal(previous.end.getFullYear(), 2025); assert.equal(previous.end.getMonth(), 11);
  assert.ok(previous.dates.some(date => date.getMonth() === 10));
  assert.ok(previous.dates.some(date => date.getMonth() === 11));
  assert.equal(analyticsMaxOffset('year', new Date(2026, 0, 1), now, options), 0);
  assert.equal(analyticsMaxOffset('year', earliest, now, { rangeMode: 'rolling' }), 0);
});

 test('Claude model, thinking, image and unknown failures provide safe actionable messages', async () => {
  for (const [status, type, message, reason, hint] of [
    [404, 'not_found_error', 'model: unavailable private-secret-data', 'model', /another model/],
    [400, 'invalid_request_error', 'thinking.budget_tokens: invalid private-secret-data', 'parameters', /Default reasoning/],
    [400, 'invalid_request_error', 'image exceeds maximum size private-secret-data', 'image', /another photo/],
    [400, 'invalid_request_error', 'private-secret-data', undefined, /could not be identified/],
  ]) {
    const client = apiClient([{ httpStatus: status, error: { type, message } }]);
    await assert.rejects(client.analyze({ aiProvider: 'claude', text: 'apple' }), error => {
      assert.equal(error.reason, reason);
      assert.match(client.friendly(error).message, hint);
      assert.ok(!JSON.stringify(error).includes('private-secret-data'));
      assert.ok(!JSON.stringify(client.friendly(error)).includes('private-secret-data'));
      return true;
    });
    assert.equal(client.calls.length, 1);
  }
});

test('current Gemini and Claude catalogs expose verified models with economical defaults', () => {
  const load = loader();
  const { PROVIDER_MODELS, DEFAULT_MODELS } = load('src/config/aiProviders.js');
  const { getAvailableModelIds } = load('src/config/aiModels.js');
  for (const id of ['gemini-4-argon', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.1-pro-preview']) {
    assert.ok(getAvailableModelIds('').includes(id));
  }
  for (const id of ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-1']) assert.ok(PROVIDER_MODELS.claude.some(model => model.id === id));
  assert.equal(DEFAULT_MODELS.gemini, 'gemini-3.5-flash-lite');
  assert.equal(DEFAULT_MODELS.claude, 'claude-haiku-4-5');
});

test('current thinking capabilities omit unsupported levels and preserve API defaults', () => {
  const { reasoningLevels, reasoningConfig } = loader()('src/config/reasoning.js');
  for (const model of ['gemini-4-argon', 'gemini-3.8-flash']) {
    assert.ok(!reasoningLevels('gemini', model).includes('minimal'));
    assert.equal(Object.keys(reasoningConfig('gemini', model, 'default')).length, 0);
  }
  assert.ok(reasoningLevels('gemini', 'gemini-3.6-flash').includes('minimal'));
  for (const model of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-1']) {
    assert.ok(!reasoningLevels('claude', model).includes('none'));
    assert.ok(reasoningLevels('claude', model).includes('xhigh'));
    assert.equal(Object.keys(reasoningConfig('claude', model, 'default')).length, 0);
  }
});

for (const model of ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-1']) {
  test(`${model}: default and high use automatic tools and sufficient output budget`, async () => {
    for (const level of ['default', 'high']) {
      const client = apiClient([response('claude')]);
      assert.equal((await client.analyze({ aiProvider: 'claude', aiModel: model, reasoningLevel: level, text: 'apple' })).calories, 52);
      const body = client.calls[0].body;
      assert.equal(body.tool_choice.type, 'auto');
      assert.equal(body.max_tokens, 16000);
      assert.equal(body.thinking?.type, level === 'default' ? undefined : 'adaptive');
      assert.equal(body.output_config?.effort, level === 'default' ? undefined : 'high');
    }
  });
}

test('new Claude automatic tools accept complete JSON fallback but reject truncated answers', async () => {
  for (const stop_reason of ['end_turn', 'max_tokens']) {
    const client = apiClient([{ stop_reason, content: [{ type: 'text', text: JSON.stringify(food) }] }]);
    const result = client.analyze({ aiProvider: 'claude', aiModel: 'claude-sonnet-5-5', text: 'apple' });
    if (stop_reason === 'end_turn') assert.equal((await result).calories, 52);
    else await assert.rejects(result, /Invalid format/);
  }
});

test('Gemini Argon reserves shared thinking/output budget with default and explicit effort', async () => {
  for (const level of ['default', 'high']) {
    const client = apiClient([response('gemini')]);
    await client.analyze({ aiProvider: 'gemini', aiModel: 'gemini-4-argon', reasoningLevel: level, text: 'apple' });
    const config = client.calls[0].body.generationConfig;
    assert.equal(config.maxOutputTokens, 32768);
    assert.equal(config.thinkingConfig?.thinkingLevel, level === 'default' ? undefined : 'high');
    for (const key of ['temperature', 'topP', 'topK', 'thinkingBudget']) assert.equal(config[key], undefined);
  }
});

test('new Claude weight analysis uses automatic tools and scales the existing nutrients', async () => {
  const client = apiClient([{ stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'portion_weight', input: { error: null, weight_g: 200, confidence: 0.9 } }] }]);
  const result = await client.analyze({ aiProvider: 'claude', aiModel: 'claude-opus-5-5', images: [{ base64Data: 'PHOTO' }], weightReference: food });
  assert.equal(result.calories, 104);
  assert.equal(client.calls[0].body.tool_choice.type, 'auto');
  assert.equal(client.calls[0].body.max_tokens, 16000);
});
