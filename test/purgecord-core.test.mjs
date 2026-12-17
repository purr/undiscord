import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { rollup } from 'rollup';

globalThis.window = { location: { href: 'https://discord.com/channels/123/456' } };

async function importBundled(relativePath) {
  const bundle = await rollup({
    input: fileURLToPath(new URL(relativePath, import.meta.url)),
  });
  const { output } = await bundle.generate({ format: 'es' });
  await bundle.close();

  const moduleUrl = `data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`;
  return import(moduleUrl);
}

const { default: PurgecordCore } = await importBundled('../src/purgecord-core.js');
const { buildPurgePlan } = await importBundled('../src/purgecord-plan.js');
const { getGuildIds, fetchGuildIds } = await importBundled('../src/utils/getIds.js');

function jsonResponse(status, body = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function historyMessage(id, authorId, content, overrides = {}) {
  return {
    id,
    channel_id: '44444444444444444',
    timestamp: '2019-01-01T00:00:00.000Z',
    content,
    type: 0,
    pinned: false,
    author: { id: authorId, username: 'tester' },
    attachments: [],
    embeds: [],
    flags: 0,
    ...overrides,
  };
}

function muteConsole() {
  const original = {
    debug: console.debug,
    error: console.error,
    info: console.info,
    log: console.log,
    warn: console.warn,
  };
  console.debug = console.error = console.info = console.log = console.warn = () => {};
  return () => Object.assign(console, original);
}

const selfId = '33333333333333333';
const accountUrl = 'https://discord.com/api/v9/users/@me';

function serverFixture(t, options = {}, deleteStatus = 204) {
  const restore = muteConsole();
  t.after(restore);
  const calls = [];
  const core = new PurgecordCore();
  Object.assign(core.options, {
    guildId: '11111111111111111', authorId: selfId, authToken: 'test-token',
    searchDelay: 0, deleteDelay: 0, jobDelay: 0, ...options,
  });
  const own = historyMessage('90000000000000000', selfId, 'hello', { hit: true });
  const foreign = historyMessage('80000000000000000', '22222222222222222', 'hello', { hit: true });
  let pages = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const method = init.method || 'GET';
    calls.push({ method, url });
    if (url === accountUrl) return jsonResponse(200, { id: selfId });
    if (method === 'DELETE') return deleteStatus === 204
      ? new Response(null, { status: 204 })
      : jsonResponse(deleteStatus, { code: 50083 });
    return pages++ ? jsonResponse(200, { total_results: 0, messages: [] })
      : jsonResponse(200, { total_results: 2, messages: [[own], [foreign]] });
  });
  const previous = window.confirm;
  window.confirm = () => true;
  t.after(() => { window.confirm = previous; });
  return { core, calls, own, foreign };
}

test('skips archived threads without reopening or retrying them', async t => {
  const { core, calls } = serverFixture(t, { preview: false }, 400);
  await core.run();
  assert.deepEqual(calls.map(c => c.method), ['GET', 'GET', 'DELETE', 'GET']);
  assert.equal(core.state.delCount, 0);
  assert.equal(core.state.failCount, 1);
});

test('rejects invalid patterns before reading or deleting anything', async t => {
  const { core, calls } = serverFixture(t, { preview: false, pattern: '[' });
  await assert.rejects(core.run(), /Invalid regular expression/);
  assert.deepEqual(calls, []);
  assert.equal(core.busy, false);
});

test('requires a verified account even on a single server', async t => {
  const { core, calls } = serverFixture(t, { preview: false, authorId: '' });
  await assert.rejects(core.run(), /Author ID/);
  assert.equal(calls.length, 0);
  core.options.authorId = '22222222222222222';
  await assert.rejects(core.run(), /does not match/);
  assert.deepEqual(calls, [{ method: 'GET', url: accountUrl }]);
});

test('preview filters foreign hits and never asks to delete or writes', async t => {
  const { core, calls } = serverFixture(t, { pattern: '^HELLO$' });
  window.confirm = () => assert.fail('Unexpected prompt');
  await core.runBatch([{ guildId: core.options.guildId }, { guildId: '55555555555555555' }]);
  assert.equal(core.previewCount, 1);
  assert.deepEqual(calls.map(c => c.method), ['GET', 'GET', 'GET', 'GET']);
  await assert.rejects(core.request(accountUrl, { method: 'DELETE' }), /read requests/);
  assert.equal(calls.length, 4);
});

test('a confirmed run excludes foreign hits and checks authors again at deletion', async t => {
  const { core, calls, own, foreign } = serverFixture(t, { preview: false });
  await core.run();
  core.state.running = true;
  await core.deleteMessage(foreign);
  await core.deleteMessage({ ...own, author: undefined });
  assert.deepEqual(calls.filter(c => c.method !== 'GET'), [
    { method: 'DELETE', url: `https://discord.com/api/v9/channels/${own.channel_id}/messages/${own.id}` },
  ]);
});

for (const [label, opts, overrides] of [
  ['another channel', { channelId: '66666666666666666' }, {}],
  ['another server', {}, { guild_id: '77777777777777777' }],
  ['context marked as a non-hit', {}, { hit: false }],
  ['below the lower bound', { minId: '91000000000000000' }, {}],
  ['at the upper bound', { maxId: '90000000000000000' }, {}],
  ['an unmatched search term', { content: 'absent' }, {}],
  ['a missing file', { hasFile: true }, {}],
  ['a pinned message', {}, { pinned: true }],
]) {
  test(`rejects server results from ${label} before confirmation and deletion`, async t => {
    const { core, calls, own } = serverFixture(t, { ...opts, preview: false });
    Object.assign(own, overrides);
    window.confirm = () => assert.fail('Out-of-scope result reached confirmation');
    await core.run();
    core.state.running = true;
    core.options.askForConfirmation = false;
    await core.deleteMessage(own);
    assert.deepEqual(calls.map(c => c.method), ['GET', 'GET', 'GET']);
  });
}

test('streamer mode keeps names, message text and target IDs out of confirmation', async t => {
  const { core, calls } = serverFixture(t, { preview: false });
  let prompt;
  window.confirm = text => { prompt = text; return false; };
  await core.run();
  assert.match(prompt, /whole server/);
  assert.doesNotMatch(prompt, /tester|hello|[0-9]{17}/);
  assert.deepEqual(calls.map(c => c.method), ['GET', 'GET']);
});

test('plans one whole-server job per unique Server ID', () => {
  const firstGuild = '11111111111111111';
  const secondGuild = '22222222222222222';
  const plan = buildPurgePlan(`${firstGuild}, ${secondGuild} ${firstGuild}`, '');

  assert.deepEqual(plan.guildIds, [firstGuild, secondGuild]);
  assert.deepEqual(plan.channelIds, []);
  assert.deepEqual(plan.jobs, [
    { guildId: firstGuild, channelId: undefined },
    { guildId: secondGuild, channelId: undefined },
  ]);
});

test('rejects ambiguous or unsafe multi-server targets', () => {
  const firstGuild = '11111111111111111';
  const secondGuild = '22222222222222222';
  const channel = '33333333333333333';

  assert.throws(
    () => buildPurgePlan(`${firstGuild},${secondGuild}`, channel),
    /leave the "Channel ID" field empty/
  );
  assert.throws(
    () => buildPurgePlan(`@me,${firstGuild}`, ''),
    /cannot be combined/
  );
});

test('parses an empty target value without inventing a literal ID', () => {
  assert.throws(() => buildPurgePlan(undefined, ''), /fill the "Server ID" field/);
});

test('loads all server IDs from Discord\'s in-memory guild store', () => {
  const runtime = () => {};
  runtime.c = {
    guildStore: {
      exports: {
        default: {
          getGuild() {},
          getGuilds() {
            return {
              '11111111111111111': { id: '11111111111111111', name: 'One' },
              '22222222222222222': { id: '22222222222222222', name: 'Two' },
            };
          },
        },
      },
    },
  };
  window.webpackChunkdiscord_app = [];
  window.webpackChunkdiscord_app.push = ([, , load]) => load(runtime);

  try {
    assert.deepEqual(getGuildIds(), [
      '11111111111111111',
      '22222222222222222',
    ]);
  } finally {
    delete window.webpackChunkdiscord_app;
  }
});

test('reads Discord\'s module cache from inside a Firefox userscript sandbox', () => {
  // The rules of Firefox's Xray vision that the lookup has to survive: globals
  // the page defined are missing from the sandbox's window, the page cannot
  // read objects the sandbox made, and page objects handed to the sandbox hide
  // the properties the page put on them.
  const guildStore = {
    exports: {
      default: {
        getGuild() {},
        getGuilds: () => ({ '11111111111111111': { id: '11111111111111111', name: 'One' } }),
      },
    },
  };
  const xrayedRequire = () => {};
  xrayedRequire.wrappedJSObject = { c: { guildStore } };

  const pageOwned = new WeakSet();
  const discordChunk = [[1], {}];
  const chunks = [discordChunk];
  chunks.push = (chunk) => {
    if (!pageOwned.has(chunk)) throw new Error('Permission denied to access property "0"');
    chunk[2](xrayedRequire);
    Array.prototype.push.call(chunks, chunk);
  };
  window.wrappedJSObject = { webpackChunkdiscord_app: chunks };
  globalThis.cloneInto = ([chunkIds, modules, runtime], target, options) => {
    assert.equal(target, window.wrappedJSObject);
    // structuredClone() rejects what the real cloneInto() rejects, e.g. symbols.
    const clone = [structuredClone(chunkIds), structuredClone(modules), options.cloneFunctions ? runtime : undefined];
    pageOwned.add(clone);
    return clone;
  };

  try {
    assert.deepEqual(getGuildIds(), ['11111111111111111']);
    assert.deepEqual([...chunks], [discordChunk]);
  } finally {
    delete window.wrappedJSObject;
    delete globalThis.cloneInto;
  }
});

test('loads all server IDs from Discord when the client store is unavailable', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  delete window.webpackChunkdiscord_app;

  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url: String(url), headers: init.headers });
    return jsonResponse(200, [
      { id: '11111111111111111', name: 'One' },
      { id: '22222222222222222', name: 'Two' },
    ]);
  };

  try {
    assert.deepEqual(await fetchGuildIds('test-token'), [
      '11111111111111111',
      '22222222222222222',
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.deepEqual(requests, [{
    url: 'https://discord.com/api/v9/users/@me/guilds?limit=200',
    headers: { Authorization: 'test-token' },
  }]);
});

test('does not retry a Cloudflare edge block while loading servers', async () => {
  const originalFetch = globalThis.fetch;
  const originalError = console.error;
  let errorLog = '';
  let requests = 0;
  console.error = (...args) => { errorLog += args.join(' '); };
  globalThis.fetch = async () => {
    requests++;
    return jsonResponse(429, { code: 40333, message: 'Cloudflare access denied' });
  };

  try {
    assert.deepEqual(await fetchGuildIds('test-token'), []);
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalError;
  }

  assert.equal(requests, 1);
  assert.match(errorLog, /Blocked by Cloudflare/);
});

test('runs each planned server as a separate whole-server search', async () => {
  const guildIds = ['11111111111111111', '22222222222222222'];
  const { jobs } = buildPurgePlan(guildIds.join(','), '');
  const originalFetch = globalThis.fetch;
  const requests = [];
  const restoreConsole = muteConsole();

  globalThis.fetch = async (url, init = {}) => {
    if (url === accountUrl) return jsonResponse(200, { id: selfId });
    requests.push({ url: String(url), method: init.method || 'GET' });
    return jsonResponse(200, { total_results: 0, messages: [] });
  };

  try {
    const core = new PurgecordCore();
    core.options = {
      ...core.options,
      authToken: 'test-token',
      preview: false,
      authorId: '33333333333333333',
      searchDelay: 0,
      jobDelay: 0,
    };
    await core.runBatch(jobs);
  } finally {
    globalThis.fetch = originalFetch;
    restoreConsole();
  }

  assert.deepEqual(requests.map(request => {
    const url = new URL(request.url);
    return {
      method: request.method,
      pathname: url.pathname,
      channelId: url.searchParams.get('channel_id'),
    };
  }), [
    { method: 'GET', pathname: `/api/v9/guilds/${guildIds[0]}/messages/search`, channelId: null },
    { method: 'GET', pathname: `/api/v9/guilds/${guildIds[1]}/messages/search`, channelId: null },
  ]);
});

test('warns that one confirmation covers the remaining batch jobs', async () => {
  const originalFetch = globalThis.fetch;
  const originalConfirm = window.confirm;
  let prompt = '';
  const restoreConsole = muteConsole();

  globalThis.fetch = async url => url === accountUrl ? jsonResponse(200, { id: selfId }) : jsonResponse(200, {
    total_results: 1,
    messages: [[{
      id: '44444444444444444',
      channel_id: '55555555555555555',
      timestamp: '2026-08-28T00:00:00.000Z',
      content: 'hello',
      type: 0,
      pinned: false,
      hit: true,
      author: { id: selfId, username: 'tester' },
      attachments: [],
      embeds: [],
      flags: 0,
    }]],
  });
  window.confirm = message => {
    prompt = message;
    return false;
  };

  try {
    const core = new PurgecordCore();
    core.options = {
      ...core.options,
      authToken: 'test-token',
      preview: false,
      authorId: selfId,
      searchDelay: 0,
      jobDelay: 0,
    };
    await core.runBatch([
      { guildId: '11111111111111111', channelId: undefined },
      { guildId: '22222222222222222', channelId: undefined },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    window.confirm = originalConfirm;
    restoreConsole();
  }

  assert.match(prompt, /job 1 of 2/);
  assert.match(prompt, /remaining jobs will continue without another confirmation/);
});

test('walks group DM history past non-matching pages and deletes only exact matches', async () => {
  const channelId = '44444444444444444';
  const authorId = '33333333333333333';
  const requests = [];
  const originalFetch = globalThis.fetch;
  const originalConfirm = window.confirm;
  const restoreConsole = muteConsole();
  let prompt = '';

  globalThis.fetch = async (url, init = {}) => {
    if (url === accountUrl) return jsonResponse(200, { id: selfId });
    const parsed = new URL(url);
    const method = init.method || 'GET';
    requests.push({ method, pathname: parsed.pathname, before: parsed.searchParams.get('before') });

    if (method === 'DELETE') return new Response(null, { status: 204 });
    if (parsed.pathname === `/api/v9/channels/${channelId}`) return jsonResponse(200, { id: channelId, type: 3 });
    if (parsed.pathname !== `/api/v9/channels/${channelId}/messages`) throw new Error(`Unexpected request: ${url}`);

    const before = parsed.searchParams.get('before');
    if (!before) {
      return jsonResponse(200, [
        historyMessage('90000000000000000', '22222222222222222', 'needle https://example.com', { attachments: [{ id: '1' }] }),
        historyMessage('80000000000000000', authorId, 'does not match'),
      ]);
    }
    if (before === '80000000000000000') {
      return jsonResponse(200, [
        historyMessage('70000000000000000', authorId, 'needle https://example.com', { attachments: [{ id: '2' }] }),
      ]);
    }
    if (before === '70000000000000000') return jsonResponse(200, []);
    throw new Error(`Unexpected cursor: ${before}`);
  };
  window.confirm = message => {
    prompt = message;
    return true;
  };

  let core;
  try {
    core = new PurgecordCore();
    core.options = {
      ...core.options,
      authToken: 'test-token',
      preview: false,
      authorId,
      guildId: '@me',
      channelId,
      content: 'needle',
      hasLink: true,
      hasFile: true,
      pattern: '^needle',
      searchDelay: 0,
      deleteDelay: 0,
    };
    await core.run();
  } finally {
    globalThis.fetch = originalFetch;
    window.confirm = originalConfirm;
    restoreConsole();
  }

  assert.deepEqual(requests, [
    { method: 'GET', pathname: `/api/v9/channels/${channelId}`, before: null },
    { method: 'GET', pathname: `/api/v9/channels/${channelId}/messages`, before: null },
    { method: 'GET', pathname: `/api/v9/channels/${channelId}/messages`, before: '80000000000000000' },
    { method: 'DELETE', pathname: `/api/v9/channels/${channelId}/messages/70000000000000000`, before: null },
    { method: 'GET', pathname: `/api/v9/channels/${channelId}/messages`, before: '70000000000000000' },
  ]);
  assert.equal(core.state.delCount, 1);
  assert.equal(core.state.failCount, 0);
  assert.equal(core.state.historyScanned, 3);
  assert.match(prompt, /scan this entire chat history/);
  assert.match(prompt, /final total is unknown/);
  assert.equal(requests.some(request => request.pathname.endsWith('/search')), false);
});

test('applies DM message bounds and stops once the lower bound is crossed', async () => {
  const channelId = '44444444444444444';
  const authorId = '33333333333333333';
  const requests = [];
  const originalFetch = globalThis.fetch;
  const originalConfirm = window.confirm;
  const restoreConsole = muteConsole();

  globalThis.fetch = async (url, init = {}) => {
    if (url === accountUrl) return jsonResponse(200, { id: selfId });
    const parsed = new URL(url);
    const method = init.method || 'GET';
    requests.push({ method, pathname: parsed.pathname, before: parsed.searchParams.get('before') });
    if (method === 'DELETE') return new Response(null, { status: 204 });
    if (parsed.pathname === `/api/v9/channels/${channelId}`) return jsonResponse(200, { id: channelId, type: 1 });
    return jsonResponse(200, [
      historyMessage('90000000000000000', authorId, 'inside range'),
      historyMessage('70000000000000000', authorId, 'below range'),
    ]);
  };
  window.confirm = () => true;

  try {
    const core = new PurgecordCore();
    core.options = {
      ...core.options,
      authToken: 'test-token',
      preview: false,
      authorId,
      guildId: '@me',
      channelId,
      minId: '75000000000000000',
      maxId: '95000000000000000',
      searchDelay: 0,
      deleteDelay: 0,
    };
    await core.run();
  } finally {
    globalThis.fetch = originalFetch;
    window.confirm = originalConfirm;
    restoreConsole();
  }

  assert.deepEqual(requests, [
    { method: 'GET', pathname: `/api/v9/channels/${channelId}`, before: null },
    { method: 'GET', pathname: `/api/v9/channels/${channelId}/messages`, before: '95000000000000000' },
    { method: 'DELETE', pathname: `/api/v9/channels/${channelId}/messages/90000000000000000`, before: null },
  ]);
});

test('refuses to reinterpret a guild archive entry as a private chat', async () => {
  const channelId = '44444444444444444';
  const originalFetch = globalThis.fetch;
  const restoreConsole = muteConsole();
  const requests = [];
  globalThis.fetch = async (url, init = {}) => {
    if (url === accountUrl) return jsonResponse(200, { id: selfId });
    requests.push({ url: String(url), method: init.method || 'GET' });
    return jsonResponse(200, { id: channelId, type: 0 });
  };

  try {
    const core = new PurgecordCore();
    core.options = {
      ...core.options,
      authToken: 'test-token',
      preview: false,
      authorId: '33333333333333333',
      guildId: '@me',
      channelId,
      searchDelay: 0,
    };
    await core.run();
  } finally {
    globalThis.fetch = originalFetch;
    restoreConsole();
  }

  assert.deepEqual(requests, [{
    url: `https://discord.com/api/v9/channels/${channelId}`,
    method: 'GET',
  }]);
});

test('plans imported DMs and group DMs as separate private-channel jobs', () => {
  const firstChannel = '44444444444444444';
  const secondChannel = '55555555555555555';
  assert.deepEqual(buildPurgePlan('@me', `${firstChannel},${secondChannel}`).jobs, [
    { guildId: '@me', channelId: firstChannel },
    { guildId: '@me', channelId: secondChannel },
  ]);
});

test('requires an author before reading any private-channel history', async () => {
  const originalFetch = globalThis.fetch;
  const restoreConsole = muteConsole();
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    throw new Error('Private history must not be requested without an author');
  };

  try {
    const core = new PurgecordCore();
    core.options = {
      ...core.options,
      authToken: 'test-token',
      preview: false,
      authorId: '',
      guildId: '@me',
      channelId: '44444444444444444',
    };
    await core.run();
  } finally {
    globalThis.fetch = originalFetch;
    restoreConsole();
  }

  assert.equal(requests, 0);
});
