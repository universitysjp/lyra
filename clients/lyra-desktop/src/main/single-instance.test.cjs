const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');

const { acquireSingleInstance } = require('./single-instance.cjs');

function makeApp({ lock = true, ready = true } = {}) {
  const app = new EventEmitter();
  app.requestSingleInstanceLock = () => lock;
  app.isReady = () => ready;
  app.quit = () => {
    app.quitCalled = true;
  };
  return app;
}

test('a process without the lock quits without registering a second-instance handler', () => {
  const app = makeApp({ lock: false });

  assert.equal(acquireSingleInstance(app, () => null, () => {}), null);
  assert.equal(app.quitCalled, true);
  assert.equal(app.listenerCount('second-instance'), 0);
});

test('a second launch restores, shows, and focuses the existing window', () => {
  const app = makeApp();
  const calls = [];
  const window = {
    isDestroyed: () => false,
    isMinimized: () => true,
    isVisible: () => false,
    restore: () => calls.push('restore'),
    show: () => calls.push('show'),
    focus: () => calls.push('focus'),
  };

  acquireSingleInstance(app, () => window, () => assert.fail('should reuse the window'));
  app.emit('second-instance');

  assert.deepEqual(calls, ['restore', 'show', 'focus']);
});

test('a second launch during startup focuses the window once it exists', () => {
  const app = makeApp({ ready: false });
  const calls = [];
  let window = null;
  const focusPending = acquireSingleInstance(app, () => window, () => {});

  app.emit('second-instance');
  window = {
    isDestroyed: () => false,
    isMinimized: () => false,
    isVisible: () => true,
    restore: () => calls.push('restore'),
    show: () => calls.push('show'),
    focus: () => calls.push('focus'),
  };
  focusPending();

  assert.deepEqual(calls, ['focus']);
});

test('a second launch recreates a missing window after startup', () => {
  const app = makeApp();
  let creates = 0;

  acquireSingleInstance(app, () => null, () => {
    creates += 1;
  });
  app.emit('second-instance');

  assert.equal(creates, 1);
});
