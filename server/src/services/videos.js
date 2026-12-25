'use strict';
const crypto = require('crypto');
const config = require('../config');
const { unavailable } = require('../errors');

/** What the player should do for a lesson. Local = stream via our authorised route; bunny = signed expiring embed URL. */
function playbackFor(lesson) {
  if (!lesson.video_provider || lesson.video_provider === 'none' || !lesson.video_ref) return { provider: 'none' };
  if (lesson.video_provider === 'local') return { provider: 'local', url: `/api/learn/lessons/${lesson.id}/video` };
  const { bunnyLibraryId: lib, bunnyTokenKey: key, bunnyEmbedHost: host, bunnyUrlTtlSeconds: ttl } = config.video;
  if (!lib || !key) throw unavailable('Video hosting is not configured yet.', 'VIDEO_NOT_CONFIGURED');
  const expires = Math.floor(Date.now() / 1000) + ttl;
  // Bunny Stream embed token: SHA256_HEX(security_key + video_id + expires). Verify against Bunny's current docs before go-live.
  const token = crypto.createHash('sha256').update(key + lesson.video_ref + expires).digest('hex');
  return { provider: 'bunny', url: `https://${host}/embed/${lib}/${lesson.video_ref}?token=${token}&expires=${expires}` };
}
module.exports = { playbackFor };
