import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BRAND_BANNER_MESSAGE,
  buildBrandBanner,
  htmlSupported,
  maybeLogBrandBanner,
  richSupported,
} from '../lib/Utils/html-app.js';
import { DEFAULT_CONNECTION_CONFIG } from '../lib/Defaults/index.js';

test('rich and html capability helpers are enabled', () => {
  assert.equal(richSupported(), true);
  assert.equal(htmlSupported(), true);
});

test('brand banner is enabled by default and supports opt-out/custom text', () => {
  const events = [];
  const logger = {
    info: (...args) => events.push(args)
  };

  assert.equal(maybeLogBrandBanner(logger, { branding: false }), false);
  assert.deepEqual(events, []);

  assert.equal(maybeLogBrandBanner(logger, DEFAULT_CONNECTION_CONFIG), true);
  assert.equal(events.length, 1);
  assert.equal(events[0][0], BRAND_BANNER_MESSAGE);

  const custom = 'CUSTOM SUPPORT TEXT';
  assert.equal(maybeLogBrandBanner(logger, { branding: { message: custom } }), true);
  assert.equal(events.at(-1)[0], custom);

  assert.equal(buildBrandBanner('   '), BRAND_BANNER_MESSAGE);
  assert.equal(DEFAULT_CONNECTION_CONFIG.branding, true);
  assert.equal(BRAND_BANNER_MESSAGE, 'Thanks for using Mickeyteam-baileys');
});
