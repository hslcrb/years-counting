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

// A reconnect proves possession of the browser's room secret. Only the room-specific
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

// Bound every delivery and charge a reserve for metadata, indexes and votes.
// Crossing a capacity boundary stops new writes, never deletes older posts.
const PAGE_SIZE = 60;
const SECURITY_WINDOW = 7 * DAY;
const IMAGE_CAP = 512 * 1024 ** 2;
const ROOM_CAP = 768 * 1024 ** 2;
const ROW_RESERVE = 4096;

// Store metadata separately so neither history reads nor broadcasts load image bytes.
export function createTables(sql) {
  const upgrading = !sql.exec("SELECT name FROM sqlite_schema WHERE type='table' AND name='timeline'").toArray().length;
  sql.exec(`
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY, author TEXT, sent INTEGER, image INTEGER, content TEXT
    );
    CREATE TABLE IF NOT EXISTS shared_media (
      id TEXT PRIMARY KEY, mime TEXT NOT NULL, bytes BLOB NOT NULL, fingerprint TEXT
    );
    CREATE INDEX IF NOT EXISTS by_fingerprint ON shared_media(fingerprint);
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
      id TEXT REFERENCES messages(id) ON DELETE CASCADE, voter TEXT, expires INTEGER, PRIMARY KEY(id, voter)
    );
    CREATE TABLE IF NOT EXISTS limits (
      client TEXT PRIMARY KEY, expires INTEGER, counts TEXT
    );
    CREATE INDEX IF NOT EXISTS limits_expiry ON limits(expires);
    CREATE TABLE IF NOT EXISTS timeline (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
      expires INTEGER
    );
    CREATE INDEX IF NOT EXISTS temporary_expiry ON timeline(expires) WHERE expires IS NOT NULL;
    CREATE INDEX IF NOT EXISTS temporary_sequence ON timeline(seq) WHERE expires IS NOT NULL;
    CREATE TABLE IF NOT EXISTS safety (
      id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
      marker TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS safety_expiry ON safety(expires);
    CREATE TABLE IF NOT EXISTS room_usage (
      id INTEGER PRIMARY KEY CHECK (id = 1), posts INTEGER NOT NULL, media INTEGER NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS add_post AFTER INSERT ON messages
    BEGIN
      UPDATE room_usage SET posts = posts + 1 WHERE id = 1;
    END;
    CREATE TRIGGER IF NOT EXISTS remove_post AFTER DELETE ON messages
    BEGIN
      UPDATE room_usage SET posts = posts - 1 WHERE id = 1;
    END;
    CREATE TRIGGER IF NOT EXISTS add_media AFTER INSERT ON shared_media
    BEGIN
      UPDATE room_usage SET media = media + length(NEW.bytes) + ${ROW_RESERVE} WHERE id = 1;
    END;
    CREATE TRIGGER IF NOT EXISTS remove_media AFTER DELETE ON shared_media
    BEGIN
      UPDATE room_usage SET media = media - length(OLD.bytes) - ${ROW_RESERVE} WHERE id = 1;
    END
  `);
  // v1 used the first message ID as its media URL.
  if (sql.exec("SELECT name FROM sqlite_schema WHERE type='table' AND name='media'").toArray().length) {
    sql.exec('INSERT OR IGNORE INTO shared_media(id,mime,bytes) SELECT id,mime,bytes FROM media');
    sql.exec('INSERT OR IGNORE INTO media_refs SELECT id,id FROM media');
    sql.exec('DROP TABLE media');
  }
  if (upgrading) {
    // At most 80 old messages and 12 files. None was posted under permanent terms.
    sql.exec('INSERT INTO timeline(id,expires) SELECT id,sent + ? FROM messages ORDER BY rowid', HOUR);
    sql.exec(`INSERT INTO room_usage VALUES (1, (SELECT COUNT(*) FROM messages),
      (SELECT COALESCE(SUM(length(bytes) + ?),0) FROM shared_media))`, ROW_RESERVE);
    if (!sql.exec('PRAGMA table_info(reports)').toArray().some(column => column.name === 'expires')) {
      sql.exec('ALTER TABLE reports ADD COLUMN expires INTEGER');
      sql.exec('UPDATE reports SET expires = (SELECT expires FROM timeline WHERE timeline.id = reports.id)');
    }
  }
  sql.exec('CREATE INDEX IF NOT EXISTS reports_expiry ON reports(expires)');
}

export function hasCapacity(sql, incomingBytes) {
  const { posts, media } = sql.exec('SELECT posts,media FROM room_usage WHERE id = 1').one();
  const extra = incomingBytes ? incomingBytes + ROW_RESERVE : 0;
  if (extra && media + extra > IMAGE_CAP) return false;
  return (posts + 1) * ROW_RESERVE + media + extra <= ROOM_CAP;
}

// Only active references in this room authorize a resend. Archiving a legacy
// image by reference would silently extend its owner's one-hour promise.
export function resolveMedia(sql, id, fingerprint, now, archived = false) {
  const criterion = id ? 's.id' : 's.fingerprint';
  return sql.exec(`SELECT s.id, s.fingerprint, s.mime FROM shared_media s
    JOIN media_refs r ON s.id = r.asset JOIN timeline t ON t.id = r.id
    WHERE ${criterion} = ? AND (t.expires IS NULL OR t.expires > ?) LIMIT 1`,
  id || fingerprint, archived ? Number.MAX_SAFE_INTEGER : now).toArray()[0];
}

export function loadMedia(sql, id, now) {
  // Older open clients construct paths from the message ID. Both lookups
  // must hit indexes, even when a room accumulates years of image references.
  const asset = resolveMedia(sql, id, null, now)?.id ?? sql.exec(`SELECT r.asset FROM media_refs r
    JOIN timeline t USING(id) WHERE r.id = ? AND (t.expires IS NULL OR t.expires > ?)`, id, now).toArray()[0]?.asset;
  if (!asset) return;
  return sql.exec('SELECT mime, bytes FROM shared_media WHERE id = ?', asset).toArray()[0];
}

export function historyPage(sql, now, before = null) {
  if (before !== null && (typeof before !== 'string' || !/^[1-9][0-9]{0,15}$/.test(before) ||
      !Number.isSafeInteger(Number(before)))) return null;
  const rows = sql.exec(`SELECT t.seq,t.expires,m.content FROM timeline t JOIN messages m USING(id)
    WHERE t.seq < ? AND (t.expires IS NULL OR t.expires > ?) ORDER BY t.seq DESC LIMIT ?`,
  before === null ? Number.MAX_SAFE_INTEGER : Number(before), now, PAGE_SIZE + 1).toArray();
  const next = rows.length > PAGE_SIZE ? String(rows[PAGE_SIZE - 1].seq) : null;
  const messages = rows.slice(0, PAGE_SIZE).reverse().map(({ content, expires }) => {
    const message = JSON.parse(content);
    if (expires !== null) message.expires = expires;
    return message;
  });
  return { messages, next };
}

export function save(sql, message, attachment, marker = null) {
  sql.exec('INSERT INTO messages VALUES (?, ?, ?, ?, ?)',
    message.id, message.author.id, message.at, Number(message.image), JSON.stringify(message));
  sql.exec('INSERT INTO timeline(id,expires) VALUES (?,?)', message.id, message.expires ?? null);
  if (marker && message.expires == null) {
    sql.exec('INSERT INTO safety VALUES (?,?,?)', message.id, marker, message.at + SECURITY_WINDOW);
  }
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

// Only the old UI's temporary rows participate in the old 80/12 count windows.
export function trim(sql, now) {
  return sql.exec(`DELETE FROM messages WHERE id IN (
    SELECT id FROM timeline WHERE expires <= ?
    UNION ALL SELECT id FROM (SELECT id FROM timeline WHERE expires IS NOT NULL
      ORDER BY seq DESC LIMIT -1 OFFSET ?)
    UNION ALL SELECT id FROM (SELECT t.id FROM timeline t JOIN messages m USING(id)
      WHERE t.expires IS NOT NULL AND m.image = 1 ORDER BY t.seq DESC LIMIT -1 OFFSET ?)
  ) RETURNING id`, now, MAX_MESSAGES, MAX_IMAGES).toArray();
}

// Votes are scoped to one message and age independently of the public text.
export function report(sql, id, author, voter, now) {
  if (!isId(id)) return 'missing';
  const [row] = sql.exec(`SELECT m.author FROM messages m JOIN timeline t USING(id)
    WHERE m.id = ? AND (t.expires IS NULL OR t.expires > ?)`, id, now).toArray();
  if (!row || row.author === author) return 'missing';
  sql.exec('DELETE FROM reports WHERE id = ? AND expires <= ?', id, now);
  sql.exec('INSERT OR IGNORE INTO reports VALUES (?, ?, ?)', id, voter, now + SECURITY_WINDOW);
  if (sql.exec('SELECT COUNT(*) AS votes FROM reports WHERE id = ?', id).one().votes < 3) return 'hidden';
  sql.exec('DELETE FROM messages WHERE id = ?', id);
  return 'removed';
}

export function cleanup(sql, now) {
  // Limit alarm work after downtime and schedule another batch if one remains.
  for (const table of ['limits', 'safety', 'reports']) {
    sql.exec(`DELETE FROM ${table} WHERE rowid IN
      (SELECT rowid FROM ${table} WHERE expires <= ? ORDER BY expires LIMIT 512)`, now);
  }
  return sql.exec(`SELECT MIN(expiry) AS due FROM (
      SELECT MIN(expires) AS expiry FROM limits
      UNION ALL SELECT MIN(expires) FROM timeline WHERE expires IS NOT NULL
      UNION ALL SELECT MIN(expires) FROM safety
      UNION ALL SELECT MIN(expires) FROM reports
    )`).one().due;
}

const quotas = { join: 24, publicJoin: 120, frame: 180, chat: 30, image: 5, media: 240, report: 6, history: 30 };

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
