// One short-lived, audio-only room per playing tab. No mailbox or user identity.
import { DurableObject } from 'cloudflare:workers'
import { sites, digest, fail } from '../mesh/edge.js'
import { tracks } from './playlist-catalog.js'

const origins = new Set(Object.values(sites).map(site => site[1]))
const protocol = 'ny-radio-v1'
export async function controlRequest(request, ctx) {
  const origin = request.headers.get('Origin')
  if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return fail(426)
  if (!origins.has(origin) || new URL(request.url).search) return fail(403)
  const parts = request.headers.get('Sec-WebSocket-Protocol')?.match(/^ny-radio-v1, *(host|remote)\.([a-zA-Z0-9_-]{43})$/)
  if (!parts || parts[1] === 'host' && origin !== sites.countdown[1]) return fail(403)
  const [, role, key] = parts
  const channel = role === 'host' ? await digest('playing:' + key) : key
  const room = ctx.exports.PlaybackChannel.getByName(channel)
  return room.fetch('https://radio.internal/' + role, { headers: { Upgrade: 'websocket' } })
}

export class PlaybackChannel extends DurableObject {
  fetch(request) {
    const role = new URL(request.url).pathname.slice(1)
    const active = this.ctx.getWebSockets('host')
    if (role !== 'host' && role !== 'remote') return fail(400)
    if (role === 'remote' && (!active.length || this.ctx.getWebSockets().length >= 13)) return fail(404)
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server, [role])
    server.serializeAttachment({ role })
    if (role === 'host') {
      for (const other of active) other.close(1000, 'replaced')
    } else {
      const state = active.at(-1).deserializeAttachment()?.state
      if (state) server.send(state)
    }
    return new Response(null, {status:101, webSocket:client, headers:{'Sec-WebSocket-Protocol':protocol}})
  }
  webSocketMessage(ws, data) {
    if (typeof data !== 'string' || data.length > 140) return ws.close(1008, 'invalid')
    const info = ws.deserializeAttachment()
    const now = Date.now()
    if (now - (info.last || 0) < 100) return
    if (info.role === 'host') {
      let value
      try { value = JSON.parse(data) } catch { return ws.close(1008,'invalid') }
      const { id, position, mode } = value ?? {}
      const song = Number.isInteger(id) && tracks[id-1]
      if (!song || !['playing','paused','armed','ended'].includes(mode) || !Number.isFinite(position)
        || position < 0 || position > song.duration + 1) return ws.close(1008, 'invalid')
      const state = JSON.stringify({id, position, mode, title: song.title, artist: song.artist, duration: song.duration})
      ws.serializeAttachment({role:'host', state, last:now})
      for (const remote of this.ctx.getWebSockets('remote')) remote.send(state)
    } else if (data === 'pause' || data === 'play') {
      ws.serializeAttachment({role:'remote', last:now})
      for (const host of this.ctx.getWebSockets('host')) host.send(data)
    }
  }
  webSocketClose(ws, code, reason) {
    if (ws.deserializeAttachment()?.role === 'host' &&
      !this.ctx.getWebSockets('host').some(peer => peer !== ws && peer.readyState === 1)) {
      for (const other of this.ctx.getWebSockets('remote')) other.close(1000, 'ended')
    }
    if (ws.readyState < 2) ws.close(1000)
  }
  webSocketError(ws) { this.webSocketClose(ws) }
}
