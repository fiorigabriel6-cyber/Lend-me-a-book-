const { env } = require('../config/env');

function applyPrivacyJitter(
  latitude,
  longitude,
  radiusMeters = env.PRIVACY_RADIUS_METERS,
  minMeters = env.PRIVACY_MIN_METERS,
  maxMeters = env.PRIVACY_MAX_METERS
) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new TypeError('Coordinates must be finite numbers');
  }
  if (minMeters < 0 || maxMeters < minMeters) {
    throw new RangeError('Invalid privacy jitter range');
  }

  const distanceMeters = minMeters + Math.sqrt(Math.random()) * (maxMeters - minMeters);
  const randomAngle = Math.random() * Math.PI * 2;
  const latitudeRadians = (latitude * Math.PI) / 180;
  const longitudeScale = Math.max(Math.cos(latitudeRadians), 0.00001);
  const latOffset =
    latitude + ((distanceMeters * Math.cos(randomAngle)) / 6378137) * (180 / Math.PI);
  const lngOffset =
    longitude +
    ((distanceMeters * Math.sin(randomAngle)) / (6378137 * longitudeScale)) * 180 /
      Math.PI;

  return {
    latitude: Number(latOffset.toFixed(6)),
    longitude: Number(lngOffset.toFixed(6)),
    radiusMeters,
    jitterMeters: Number(distanceMeters.toFixed(2))
  };
}

module.exports = { applyPrivacyJitter };
