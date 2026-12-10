process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';
process.env.JWT_SECRET ||= 'test-secret-that-is-at-least-32-characters';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateIsbn, normalizeIsbn } = require('../src/services/isbnService');
const { applyPrivacyJitter } = require('../src/services/privacyGeoService');

test('normalizes and validates ISBN-10 and ISBN-13 values', () => {
  assert.equal(normalizeIsbn('978-0-306-40615-7'), '9780306406157');
  assert.equal(validateIsbn('0-306-40615-2'), true);
  assert.equal(validateIsbn('978-0-306-40615-7'), true);
  assert.equal(validateIsbn('978-0-306-40615-8'), false);
});

test('jitter keeps coordinates within the configured privacy radius', () => {
  const origin = { latitude: -34.6037, longitude: -58.3816 };
  const radius = 300;
  const shifted = applyPrivacyJitter(origin.latitude, origin.longitude, radius);

  const earthRadius = 6378137;
  const toRadians = value => (value * Math.PI) / 180;
  const latDelta = toRadians(shifted.latitude - origin.latitude);
  const lngDelta = toRadians(shifted.longitude - origin.longitude);
  const a =
    Math.sin(latDelta / 2) ** 2 +
    Math.cos(toRadians(origin.latitude)) *
      Math.cos(toRadians(shifted.latitude)) *
      Math.sin(lngDelta / 2) ** 2;
  const distance = 2 * earthRadius * Math.asin(Math.sqrt(a));

  assert.equal(shifted.radiusMeters, radius);
  assert.ok(shifted.jitterMeters >= 80);
  assert.ok(shifted.jitterMeters <= 220);
  assert.ok(distance <= radius + 0.001);
  assert.notEqual(shifted.latitude, origin.latitude);
  assert.notEqual(shifted.longitude, origin.longitude);
});
