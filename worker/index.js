import { controlRequest } from "./radio.js";
export { PlaybackChannel } from "./radio.js";
import { rollingRequest } from './rolling.js';
export { RollingBoard } from './rolling.js';
import { humanRequest } from './human.js';
export { HumanExchange } from './human.js';
import { askedRequest } from './asked.js';
import { playlistRequest } from './playlist.js';
import { network } from './network.js';
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import { getState } from '../src/clock.js';
import { meshApi } from '../mesh/edge.js';

// Cross-service RPC exposes public counts only. No caller-selected paper or account.
export class RollingDirectory extends WorkerEntrypoint {
  async overview() {
    return this.ctx.exports.RollingBoard.getByName('new-year-2027').overview();
  }
}

export class MeshDirectory extends WorkerEntrypoint {
  highlight() {
    const {year, remaining} = getState(Date.now());
    const days = Math.ceil(remaining / 86400000);
    return {id:'countdown', detail:year + '년 서울 자정 · ' + (days ? 'D−' + days : '새해가 밝았습니다')};
  }
}
import { galleryRequest } from './gallery.js';
export { PresetGallery } from './gallery.js';
import { parseAttachment } from './media.js';
import { compact, isAbusive } from './moderation.js';
import {
  DAY, HOUR, MINUTE, MAX_FRAME, anonymousUser, chatText, consume, createTables,
  cleanup, hasCapacity, historyPage, identify, isId, loadMedia, newVideo, pace, playback, remove, report, resolveMedia, save, trim,
} from './room.js';

const missing = '방을 찾을 수 없거나 만료됐어요.';
const slowDown = '요청이 너무 많아요. 잠시 후 다시 시도해 주세요.';
const invalid = '요청을 확인해 주세요.';
const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
};
const fail = (status, message) => Response.json({ message }, { status, headers });

async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

async function createRoom(request, rooms, client) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return fail(415, invalid);
  }
  const chunks = [];
  let size = 0;
  if (request.body) {
    for await (const chunk of request.body) {
      size += chunk.byteLength;
      if (size > 4096) return fail(413, invalid);
      chunks.push(chunk);
    }
  }
  const data = await new Response(new Blob(chunks)).json().catch(() => null);
  const video = newVideo(data?.videoId, Date.now());
  if (!video) return fail(400, '유튜브 영상 주소를 확인해 주세요.');
  if (!await rooms.getByName('create:' + client).allowCreate()) return fail(429, slowDown);
  const room = crypto.randomUUID();
  const hostKey = crypto.randomUUID();
  await rooms.getByName(room).create(video, await digest(hostKey));
  return Response.json({ room, hostKey }, { status: 201, headers });
}

export default {
  async fetch(request, env, ctx) {
    const { origin, pathname } = new URL(request.url);
    if (pathname.startsWith('/api/mesh/')) return meshApi(request, env, 'countdown');
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (pathname === '/api/rolling' || pathname.startsWith('/api/rolling/')) return rollingRequest(request, env, ctx);
    if (pathname.startsWith('/api/asked/')) return askedRequest(request, env, ctx);
    if (pathname === '/api/playlist/control') return controlRequest(request, ctx);
    if (pathname === '/api/playlist' || pathname.startsWith('/api/playlist/')) return playlistRequest(request, env, ctx);
    if (pathname.startsWith('/api/human/')) return humanRequest(request, ctx);
    if (pathname === '/api/presets' || pathname.startsWith('/api/presets/')) return galleryRequest(request, ctx);

    const match = /^\/api\/rooms\/([^/]+)\/(socket|media\/([^/]+))$/.exec(pathname);
    const [, room, action, mediaId] = match ?? [];
    const creating = pathname === '/api/rooms';
    if (!creating && (!(room === 'public' || isId(room)) || (mediaId && !isId(mediaId)))) {
      return fail(404, missing);
    }
    if (request.method !== (creating ? 'POST' : 'GET')) return fail(405, invalid);
    if (!mediaId && request.headers.get('Origin') !== origin.replace(/^ws/, 'http')) return fail(403, invalid);

    const client = await digest(network(request));
    const rooms = ctx.exports.CountdownRoom;
    if (creating) return createRoom(request, rooms, client);
    const stub = rooms.getByName(room);
    if (action === 'socket') {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return fail(426, invalid);
      const upgrade = new Request(origin + pathname, { headers: { Upgrade: 'websocket' } });
      upgrade.headers.set('X-Room-Client', client);
      // Trust only Cloudflare's signal, when available. Never forward a caller's claim.
      const bot = request.cf?.botManagement;
      upgrade.headers.set('X-Room-Automated', bot?.verifiedBot || bot?.score === 1 ? '1' : '0');
      const response = await stub.fetch(upgrade);
      if (response.status !== 404 && response.status !== 429) return response;
      // Browsers hide handshake failures. Give the client a usable close code and reason.
      const { message } = await response.json();
      const [browser, server] = Object.values(new WebSocketPair());
      server.accept();
      server.close(response.status === 404 ? 4004 : 4029, message);
      return new Response(null, { status: 101, webSocket: browser });
    }
    return stub.media(mediaId, client);
  },
};

function send(socket, text) {
  try {
    socket.send(text);
  } catch {
    socket.close(1011);
  }
}

export class CountdownRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.storage = ctx.storage;
    this.kv = ctx.storage.kv;
    this.sql = ctx.storage.sql;
    // A room may wake with pre-upgrade sockets. Creation counters and unknown
    // invitations must stay table-free.
    if (this.kv.get('expires') !== undefined) this.storage.transactionSync(() => createTables(this.sql));
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"type":"ping"}', '{"type":"pong"}'));
  }

  // Creation limits have their own short-lived object per IP, independent of room IDs.
  async allowCreate() {
    const now = Date.now();
    let limit = this.kv.get('creates');
    if (!limit || limit.until <= now) limit = { until: now + MINUTE, count: 0 };
    if (++limit.count > 5) return false;
    this.kv.put('creates', limit);
    if (limit.count === 1) await this.storage.setAlarm(limit.until);
    return true;
  }

  async create(video, hostHash) {
    this.storage.transactionSync(() => createTables(this.sql));
    this.kv.put('host', hostHash);
    this.kv.put('video', video);
    this.kv.put('expires', Date.now() + DAY);
    await this.storage.setAlarm(this.kv.get('expires'));
  }

  #peers(except) {
    return this.ctx.getWebSockets().filter(ws => ws !== except && ws.readyState === WebSocket.OPEN);
  }

  #broadcast(event, peers = this.#peers()) {
    const text = JSON.stringify(event);
    for (const ws of peers) send(ws, text);
  }

  #available(now) {
    const expires = this.kv.get('expires');
    if (expires === undefined) return false;
    return expires === null || expires > now || this.#peers().length > 0;
  }

  async #allow(client, action, now) {
    if (!consume(this.sql, client, action, now)) return false;
    const next = await this.storage.getAlarm();
    if (next === null || next > now + MINUTE) await this.storage.setAlarm(now + MINUTE);
    return true;
  }

  async media(id, client) {
    const now = Date.now();
    if (!this.#available(now)) return fail(404, missing);
    if (!await this.#allow(client, 'media', now)) return fail(429, slowDown);
    const file = loadMedia(this.sql, id, now);
    if (!file) return fail(404, '이미지가 없거나 만료됐어요.');
    return new Response(file.bytes, {
      headers: { ...headers, 'Content-Type': file.mime, 'Content-Security-Policy': "default-src 'none'; sandbox" },
    });
  }

  async fetch(request) {
    const now = Date.now();
    // Never initialize storage for unrecognized or expired invitation links.
    if (new URL(request.url).pathname === '/api/rooms/public/socket' && this.kv.get('expires') === undefined) {
      this.storage.transactionSync(() => createTables(this.sql));
      this.kv.put('expires', null);
    }
    if (!this.#available(now)) return fail(404, missing);
    const client = request.headers.get('X-Room-Client');
    const everyone = !this.kv.get('host');
    if (!await this.#allow(client, everyone ? 'publicJoin' : 'join', now)) return fail(429, slowDown);
    const peers = this.#peers();
    if (peers.length >= (everyone ? 512 : 100) || this.ctx.getWebSockets(client).length >= 10) {
      return fail(429, '접속 인원이 가득 찼어요. 잠시 후 다시 시도해 주세요.');
    }
    const [browser, server] = Object.values(new WebSocketPair());
    const self = anonymousUser();
    this.ctx.acceptWebSocket(server, [client]);
    const automated = request.headers.get('X-Room-Automated') === '1';
    server.serializeAttachment({ self, client, host: false, automated, identified: false });
    const count = peers.length + 1;
    send(server, JSON.stringify({
      type: 'hello', self, count, ...historyPage(this.sql, now),
      video: this.kv.get('video') ?? null, serverTime: now,
    }));
    this.#broadcast({ type: 'count', count }, peers);
    return new Response(null, { status: 101, webSocket: browser });
  }

  #trim(now) {
    for (const { id } of trim(this.sql, now)) this.#broadcast({ type: 'delete', id });
  }

  async #marker(client, at) {
    // Scope each marker to one room and UTC date. Only the network digest
    // enters this calculation. The sender's address is never stored.
    if (!this.markerKey) {
      let secret = this.kv.get('safetySecret');
      if (!secret) {
        secret = crypto.getRandomValues(new Uint8Array(32));
        this.kv.put('safetySecret', secret);
      }
      this.markerKey = crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    }
    const input = new TextEncoder().encode(Math.floor(at / DAY) + ':' + client);
    const signature = await crypto.subtle.sign('HMAC', await this.markerKey, input);
    return btoa(String.fromCharCode(...new Uint8Array(signature)));
  }

  async webSocketMessage(ws, raw) {
    const now = Date.now();
    const { client } = ws.deserializeAttachment();
    const error = message => send(ws, JSON.stringify({ type: 'error', message }));
    if (typeof raw !== 'string' || raw.length > MAX_FRAME || new TextEncoder().encode(raw).length > MAX_FRAME) {
      return ws.close(1009, '메시지가 너무 커요.');
    }
    if (!await this.#allow(client, 'frame', now)) return ws.close(4029, slowDown);
    const session = ws.deserializeAttachment();
    let data;
    try { data = JSON.parse(raw); } catch { return error(invalid); }
    const everyone = !this.kv.get('host');
    if (everyone && session.automated && ['chat', 'report'].includes(data?.type)) {
      return error('자동화된 연결에서는 공개 채팅에 글을 쓰거나 신고할 수 없어요.');
    }
    switch (data?.type) {
      case 'ping':
        return send(ws, '{"type":"pong"}');
      case 'identify': {
        const self = await identify(this.ctx.id.toString(), data.key);
        if (!self) return error(invalid);
        // Authentication and identification may finish in either order.
        // Older, still-open pages promise one-hour retention. Only current pages
        // explicitly advertise the new notice when identifying the sender.
        ws.serializeAttachment({ ...ws.deserializeAttachment(), self, identified: true, archive: data.archive === true });
        return send(ws, JSON.stringify({ type: 'identity', self }));
      }
      case 'history': {
        if (typeof data.before !== 'string') return error(invalid);
        if (!consume(this.sql, client, 'history', now)) return error(slowDown);
        const page = historyPage(this.sql, now, data.before);
        if (!page) return error(invalid);
        return send(ws, JSON.stringify({ type: 'history', before: data.before, ...page }));
      }
      case 'host': {
        const hostHash = this.kv.get('host');
        if (!hostHash || !isId(data.hostKey) || hostHash !== await digest(data.hostKey)) {
          return error('방장 권한을 확인할 수 없어요.');
        }
        ws.serializeAttachment({ ...ws.deserializeAttachment(), host: true });
        return send(ws, '{"type":"host","ok":true}');
      }
      case 'video':
      case 'playback': {
        if (!session.host) return error('방장만 영상을 조작할 수 있어요.');
        const video = data.type === 'video' ? newVideo(data.videoId, now) :
          playback(this.kv.get('video'), data, now);
        if (!video) return error(invalid);
        this.kv.put('video', video);
        return this.#broadcast({ type: 'video', video, serverTime: now });
      }
      case 'report': {
        if (!everyone || !isId(data.id)) return error(invalid);
        if (!consume(this.sql, client, 'report', now)) return error(slowDown);
        const voter = await digest('report:' + data.id + ':' + client);
        const result = this.storage.transactionSync(() => report(this.sql, data.id, session.self.id, voter, now));
        if (result === 'missing') return error('이미 사라졌거나 신고할 수 없는 메시지예요.');
        send(ws, JSON.stringify({ type: 'reported', id: data.id }));
        if (result === 'removed') this.#broadcast({ type: 'delete', id: data.id });
        return;
      }
      case 'delete':
        if (!remove(this.sql, data.id, session)) return error('삭제할 수 없는 메시지예요.');
        return this.#broadcast({ type: 'delete', id: data.id });
      case 'chat': {
        if (session.identified === false) return error('채팅 연결 후 다시 보내 주세요.');
        const archived = session.archive === true;
        const reuse = data.mediaId != null;
        if (reuse && (!isId(data.mediaId) || data.image != null)) return error(invalid);
        const image = reuse || data.image != null;
        const text = chatText(data.text, image);
        if (text === null) return error('메시지는 300자까지 보낼 수 있어요.');
        if (!consume(this.sql, session.client, 'chat', now) ||
            (image && !consume(this.sql, session.client, 'image', now))) return error(slowDown);
        if (isAbusive(text)) return error('다른 사람을 비하하거나 위협하는 표현을 고쳐 주세요.');
        let attachment;
        if (image && !reuse) {
          try { attachment = parseAttachment(data.image); } catch (cause) { return error(cause.message); }
          const bytes = await crypto.subtle.digest('SHA-256', attachment.bytes);
          attachment.fingerprint = btoa(String.fromCharCode(...new Uint8Array(bytes)));
        }
        const normalized = compact(text);
        if (everyone && !normalized && !image) return error('보이는 글자를 입력해 주세요.');
        const textHash = everyone && normalized ? await digest(client + ':' + normalized) : null;
        const marker = archived ? await this.#marker(client, now) : null;
        // No awaits from lookup to commit. A concurrent trim/delete cannot leave an orphan.
        const at = Date.now();
        const existing = image && resolveMedia(this.sql, data.mediaId, attachment?.fingerprint, at, archived);
        if (reuse && !existing) return error('사진이 만료됐거나 이전 보관 기준의 사진이라 재사용할 수 없어요.');
        if (!hasCapacity(this.sql, existing ? 0 : attachment?.bytes.byteLength)) {
          return error(image ? '사진 보관 공간이 부족해요. 글만 보내 보세요.' : '대화 보관 공간이 부족해요. 기존 글은 계속 읽을 수 있어요.');
        }
        const id = crypto.randomUUID();
        const message = { id, author: session.self, text, at, image };
        if (!archived) message.expires = at + HOUR;
        if (image) {
          message.mediaId = existing?.id ?? id;
          message.mediaType = existing?.mime ?? attachment.mime;
        }
        if (everyone) {
          const fingerprint = existing?.fingerprint ?? attachment?.fingerprint ?? existing?.id;
          // An intentional new caption can quote a photo. Empty or identical repeats
          // still hit the spam guard and all references spend the normal image quota.
          const signature = image ? fingerprint + ':' + (textHash ?? '') : null;
          const status = pace(this.sql, client, at, textHash, signature);
          if (status === 'repeat') return error('같은 글이나 이미지를 연달아 보낼 수 없어요.');
          if (status === 'fast') return error('메시지를 너무 빨리 보내고 있어요. 잠시 후 다시 보내 주세요.');
        }
        this.storage.transactionSync(() => {
          save(this.sql, message, existing ? null : attachment, marker);
          // The first archived post makes an invitation durable. Keep using the
          // host credential (not this expiry sentinel) to distinguish private rooms.
          if (archived && this.kv.get('expires') !== null) this.kv.put('expires', null);
        });
        if (!archived) this.#trim(at);
        return this.#broadcast({ type: 'chat', message });
      }
      default:
        return error(invalid);
    }
  }

  webSocketClose(ws) {
    ws.close();
    const peers = this.#peers(ws);
    if (!peers.length && this.kv.get('host') && this.kv.get('expires') !== null) {
      this.kv.put('expires', Date.now() + DAY);
    }
    this.#broadcast({ type: 'count', count: peers.length }, peers);
  }

  webSocketError(ws) {
    this.webSocketClose(ws);
  }

  async alarm() {
    const now = Date.now();
    const creates = this.kv.get('creates');
    if (creates) {
      if (creates.until > now) return this.storage.setAlarm(creates.until);
      return this.storage.deleteAll();
    }
    let expires = this.kv.get('expires');
    if (expires === undefined) return;
    if (expires !== null && expires <= now) {
      if (!this.#peers().length) return this.storage.deleteAll();
      expires = now + DAY;
      this.kv.put('expires', expires);
    }
    this.#trim(now);
    const due = Math.min(expires ?? Infinity, cleanup(this.sql, now) ?? Infinity);
    if (Number.isFinite(due)) await this.storage.setAlarm(Math.max(due, now + 1));
  }
}
