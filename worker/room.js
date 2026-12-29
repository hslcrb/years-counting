export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const MAX_FRAME = 1_405_000;
const MAX_MESSAGES = 80;
const MAX_IMAGES = 12;

export function isId(value) {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}

export function newVideo(videoId, now) {
  if (typeof videoId !== 'string' || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;
  return { videoId, playing: false, position: 0, updatedAt: now };
}

export function playback(video, { videoId, playing, position }, now) {
  if (!video || videoId !== video.videoId || typeof playing !== 'boolean' || !Number.isFinite(position) ||
      position < 0 || position > 7 * 86_400) return null;
  return { videoId: video.videoId, playing, position, updatedAt: now };
}

export function anonymousUser(id = crypto.randomUUID()) {
  const names = ['별빛', '달빛', '노을', '눈꽃', '구름', '햇살', '은하', '소원'];
  const name = names[parseInt(id[0], 16) % names.length];
  return { id, name: name + String(parseInt(id.slice(1, 5), 16) % 10000).padStart(4, '0') };
}

// A reconnect proves possession of the tab's secret. Only the room-specific
// pseudonym is attached to the socket and stored as a message author.
export async function identify(roomId, key) {
  if (!isId(key)) return null;
  const input = new TextEncoder().encode(`countdown:author:${roomId}:${key}`);
  const hash = await crypto.subtle.digest('SHA-256', input);
  const bytes = new Uint8Array(hash, 0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return anonymousUser([hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16),
    hex.slice(16, 20), hex.slice(20)].join('-'));
}

export function chatText(text, hasImage) {
  if (typeof text !== 'string' || text.length > 600 ||
      /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(text)) return null;
  const trimmed = text.trim();
  if ((!trimmed && !hasImage) || [...trimmed].length > 300) return null;
  return trimmed;
}

// Store metadata separately so neither history reads nor broadcasts load image bytes.
export function createTables(sql) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY, author TEXT, sent INTEGER, image INTEGER, content TEXT
    );
    CREATE TABLE IF NOT EXISTS shared_media (
      id TEXT PRIMARY KEY, mime TEXT NOT NULL, bytes BLOB NOT NULL, fingerprint TEXT
    );
    CREATE TABLE IF NOT EXISTS media_refs (
      id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
      asset TEXT NOT NULL REFERENCES shared_media(id)
    );
    CREATE INDEX IF NOT EXISTS by_asset ON media_refs(asset);
    CREATE TRIGGER IF NOT EXISTS collect_image AFTER DELETE ON media_refs
    BEGIN
      DELETE FROM shared_media WHERE id = OLD.asset
        AND NOT EXISTS(SELECT 1 FROM media_refs WHERE asset = OLD.asset);
    END;
    CREATE TABLE IF NOT EXISTS reports (
      id TEXT REFERENCES messages(id) ON DELETE CASCADE, voter TEXT, PRIMARY KEY(id, voter)
    );
    CREATE TABLE IF NOT EXISTS limits (
      client TEXT PRIMARY KEY, expires INTEGER, counts TEXT
    )
  `);
  // Upgrade occupied rooms in-place. v1 used the first message ID as its media URL.
  if (sql.exec("SELECT name FROM sqlite_schema WHERE type='table' AND name='media'").toArray().length) {
    sql.exec('INSERT OR IGNORE INTO shared_media(id,mime,bytes) SELECT id,mime,bytes FROM media');
    sql.exec('INSERT OR IGNORE INTO media_refs SELECT id,id FROM media');
    sql.exec('DROP TABLE media');
  }
}

// Only active references in this room authorize a resend. No BLOB is read here.
export function resolveMedia(sql, id, fingerprint, now) {
  const criterion = id ? 's.id' : 's.fingerprint';
  return sql.exec(`SELECT s.id, s.fingerprint, s.mime FROM shared_media s
    JOIN media_refs r ON s.id = r.asset JOIN messages m ON m.id = r.id
    WHERE ${criterion} = ? AND m.sent > ? LIMIT 1`, id || fingerprint, now - HOUR).toArray()[0];
}

export function loadMedia(sql, id, now) {
  // Older open clients still construct the path from the message ID.
  return sql.exec(`SELECT s.mime, s.bytes FROM media_refs r JOIN messages m USING (id)
    JOIN shared_media s ON s.id = r.asset WHERE (s.id = ? OR m.id = ?)
    AND m.sent > ? LIMIT 1`, id, id, now - HOUR).toArray()[0];
}

export function history(sql, now) {
  return sql.exec('SELECT content FROM messages WHERE sent > ? ORDER BY rowid', now - HOUR)
    .toArray().map(({ content }) => JSON.parse(content));
}

export function save(sql, message, attachment) {
  sql.exec('INSERT INTO messages VALUES (?, ?, ?, ?, ?)',
    message.id, message.author.id, message.at, Number(message.image), JSON.stringify(message));
  if (attachment) {
    sql.exec('INSERT INTO shared_media VALUES (?, ?, ?, ?)',
      message.id, attachment.mime, attachment.bytes, attachment.fingerprint ?? null);
  }
  if (message.image) {
    sql.exec('INSERT INTO media_refs VALUES (?, ?)', message.id, message.mediaId ?? message.id);
  }
}

export function remove(sql, id, session) {
  if (!isId(id)) return false;
  return sql.exec('DELETE FROM messages WHERE id = ? AND (author = ? OR ? = 1) RETURNING id',
    id, session.self.id, Number(session.host)).toArray().length === 1;
}

export function trim(sql, now) {
  return sql.exec(`DELETE FROM messages WHERE sent <= ?
    OR rowid IN (SELECT rowid FROM messages ORDER BY rowid DESC LIMIT -1 OFFSET ?)
    OR rowid IN (SELECT rowid FROM messages WHERE image = 1 ORDER BY rowid DESC LIMIT -1 OFFSET ?)
    RETURNING id`, now - HOUR, MAX_MESSAGES, MAX_IMAGES).toArray();
}

// Votes are scoped to one message. The voter token is derived server-side and
// never part of the broadcast or the user's chat pseudonym.
export function report(sql, id, author, voter, now) {
  if (!isId(id)) return 'missing';
  const [row] = sql.exec('SELECT author FROM messages WHERE id = ? AND sent > ?', id, now - HOUR).toArray();
  if (!row || row.author === author) return 'missing';
  sql.exec('INSERT OR IGNORE INTO reports (id, voter) VALUES (?, ?)', id, voter);
  if (sql.exec('SELECT COUNT(*) AS votes FROM reports WHERE id = ?', id).one().votes < 3) return 'hidden';
  sql.exec('DELETE FROM messages WHERE id = ?', id);
  return 'removed';
}

const quotas = { join: 24, publicJoin: 120, frame: 180, chat: 30, image: 5, media: 240, report: 6 };

// A shared per-IP budget survives reconnects, multiple tabs, and hibernation.
export function consume(sql, client, action, now) {
  const [prior] = sql.exec('SELECT expires, counts FROM limits WHERE client = ?', client).toArray();
  // Auto-open adds passive readers. Leave room for short-lived pacing rows.
  if (!prior && sql.exec('SELECT COUNT(*) AS n FROM limits').one().n >= 2048) return false;
  const active = prior && prior.expires > now;
  const counts = active ? JSON.parse(prior.counts) : {};
  if ((counts[action] ?? 0) >= quotas[action]) return false;
  counts[action] = (counts[action] ?? 0) + 1;
  sql.exec('INSERT OR REPLACE INTO limits VALUES (?, ?, ?)',
    client, active ? prior.expires : now + MINUTE, JSON.stringify(counts));
  return true;
}

// Public rooms accept a short exchange, then replenish at one message per
// two seconds per network. Reconnecting or rotating identities won't reset it.
// Store only short-lived fingerprints and timing data, never another text copy.
export function pace(sql, client, now, textHash, imageHash) {
  const key = 'pace:' + client;
  const [prior] = sql.exec('SELECT counts FROM limits WHERE client = ? AND expires > ?', key, now).toArray();
  const previous = prior ? JSON.parse(prior.counts) : { at: now, credit: 4000, recent: [] };
  const credit = Math.min(4000, previous.credit + Math.max(0, now - previous.at));
  const recent = previous.recent.filter(item => item.at > now - 30_000);
  if (recent.some(item => (imageHash && item.image === imageHash) ||
      (textHash && item.at > now - 12_000 && item.text === textHash))) return 'repeat';
  if (credit < 2000) return 'fast';
  recent.push({ at: now, text: textHash, image: imageHash });
  sql.exec('INSERT OR REPLACE INTO limits VALUES (?, ?, ?)', key, now + MINUTE,
    JSON.stringify({ at: now, credit: credit - 2000, recent }));
  return 'ok';
}
