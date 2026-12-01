// Anarchy community bot: polling (no server or public URL needed) + music in live rooms.
//
//   npm install                                        (only needed for music: @livekit/rtc-node)
//   BOT_TOKEN=anb_... node community-bot.mjs          (Node 20+; music also needs ffmpeg on PATH)
//   BOT_LANG=es BOT_TOKEN=anb_... node community-bot.mjs   (Spanish replies)
//
// Create the token in the app: ACM > Community Bot (the Agent does this). The bot must have NO webhook.
// Commands (default prefix "!"): help, ping, dice, coin, poll <question>, close (reply to a poll), rooms,
// and for music: join, leave, tracks, play <number|name>, stop. Put audio files in ./music (or set MUSIC_DIR).
// Type !join in a live room's chat: the bot joins that room, and !play picks from YOUR folder only.
// Screen share / video is not possible: the join permit only allows publishing a microphone track.

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { createServer } from 'node:http'

// Health endpoint for hosts that need an open port (e.g. Render free web service). Point an uptime pinger at it.
createServer((_req, res) => res.end('ok')).listen(Number(process.env.PORT) || 3000)
import { randomUUID } from 'node:crypto'

const BASE = 'https://api.anarchyapps.org/bot-api/v1'
const TOKEN = process.env.BOT_TOKEN
if (!TOKEN) {
  console.error('Set BOT_TOKEN first.')
  process.exit(1)
}
const LANG = process.env.BOT_LANG === 'es' ? 'es' : 'en'
const CURSOR_FILE = 'cursor.txt'
const STAFF = new Set([100, 101, 102]) // Agent, leader, curator (author.role)

const T = {
  en: {
    status: 'Type !help',
    hello: (t) => `Hi ${t}! Type !help to see what I can do.`,
    help: 'Commands: !ping, !dice, !coin, !poll <question>, !close (reply to a poll, staff only), !rooms, !join, !leave, !tracks, !play <track>, !stop',
    pong: 'pong',
    again: 'Again',
    pongTo: (n) => `pong, ${n}`,
    coin: (heads) => (heads ? 'Heads' : 'Tails'),
    needQ: 'Usage: !poll <question>',
    yes: 'Yes',
    no: 'No',
    poll: (q, y, n) => `📊 ${q}\nYes: ${y} · No: ${n}`,
    closed: (q, y, n) => `🔒 Poll closed: ${q}\nYes: ${y} · No: ${n}`,
    staffOnly: 'Only staff can do that.',
    replyToPoll: 'Reply to the poll message with !close.',
    noRooms: 'No live rooms right now.',
    rooms: 'Live rooms',
    someone: 'someone',
    joined: 'Joined the room. Use !play <track>, !tracks to list them.',
    joinFail: (c) => `Could not join (${c}). Use !join inside a live room's chat.`,
    notInRoom: 'I am not in this room. Use !join here first.',
    notReady: 'Still getting permission to speak, try again in a few seconds.',
    noTracks: 'No tracks found. Put audio files in the music folder.',
    tracks: 'Tracks',
    noTrack: 'Track not found. See !tracks.',
    playing: (n) => `▶️ Playing: ${n}`,
    stopped: '⏹️ Stopped.',
    left: 'Left the room.',
  },
  es: {
    status: 'Escribe !help',
    hello: (t) => `¡Hola, ${t}! Escribe !help para ver lo que sé hacer.`,
    help: 'Comandos: !ping, !dice, !coin, !poll <pregunta>, !close (responde a una encuesta, solo staff), !rooms, !join, !leave, !tracks, !play <pista>, !stop',
    pong: 'pong',
    again: 'Otra vez',
    pongTo: (n) => `pong, ${n}`,
    coin: (heads) => (heads ? 'Cara' : 'Cruz'),
    needQ: 'Uso: !poll <pregunta>',
    yes: 'Sí',
    no: 'No',
    poll: (q, y, n) => `📊 ${q}\nSí: ${y} · No: ${n}`,
    closed: (q, y, n) => `🔒 Encuesta cerrada: ${q}\nSí: ${y} · No: ${n}`,
    staffOnly: 'Solo el staff puede hacer eso.',
    replyToPoll: 'Responde al mensaje de la encuesta con !close.',
    noRooms: 'No hay salas en vivo ahora.',
    rooms: 'Salas en vivo',
    someone: 'alguien',
    joined: 'Entré a la sala. Usa !play <pista>, y !tracks para ver la lista.',
    joinFail: (c) => `No pude entrar (${c}). Usa !join en el chat de una sala en vivo.`,
    notInRoom: 'No estoy en esta sala. Usa !join aquí primero.',
    notReady: 'Aún me están dando permiso para hablar, intenta en unos segundos.',
    noTracks: 'No hay pistas. Pon archivos de audio en la carpeta music.',
    tracks: 'Pistas',
    noTrack: 'No encontré esa pista. Mira !tracks.',
    playing: (n) => `▶️ Sonando: ${n}`,
    stopped: '⏹️ Detenido.',
    left: 'Salí de la sala.',
  },
}[LANG]

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// --- API client -------------------------------------------------------------

async function api(method, path, body, extraHeaders = {}) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(BASE + path, {
      method,
      headers: {
        Authorization: `Bot ${TOKEN}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...extraHeaders,
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    const data = await res.json().catch(() => ({}))
    if (res.status === 429 || res.status === 503) {
      await sleep((Number(res.headers.get('retry-after')) || 2) * 1000)
      continue // same Idempotency-Key on retry, so a send is never published twice
    }
    if (!res.ok) {
      throw Object.assign(new Error(data['anarchy:message'] || res.statusText), {
        status: res.status,
        code: data['anarchy:error'],
        field: data['anarchy:field'],
      })
    }
    return data
  }
  throw new Error('Too many retries')
}

const send = (threadId, content, { buttons, replyTo } = {}) =>
  api(
    'POST',
    `/threads/${threadId}/messages`,
    { content, buttons, replyMessageId: replyTo },
    { 'Idempotency-Key': randomUUID() },
  )

const edit = (threadId, messageId, patch) => api('PATCH', `/threads/${threadId}/messages/${messageId}`, patch)

// --- Bot logic --------------------------------------------------------------

// Open polls: messageId -> { question, votes: Map<uid, 'yes' | 'no'> }. In memory only: lost on restart.
const polls = new Map()
const tally = (p) => {
  const v = [...p.votes.values()]
  return [v.filter((x) => x === 'yes').length, v.filter((x) => x === 'no').length]
}

// --- Music in live rooms ----------------------------------------------------
// Flow: POST /live-rooms/:id/join gives a 60 s LiveKit permit that can only publish a microphone track.
// We connect without subscribing (the bot never hears anyone), wait for the room.ready event, then publish.

const MUSIC_DIR = process.env.MUSIC_DIR ?? './music'
const SAMPLE_RATE = 48000
const FRAME = 480 // 10 ms of mono audio
const rooms = new Map() // threadId -> { room, connecting, source, track, ready, ff }
let lk // @livekit/rtc-node, loaded on first !join so text-only use needs no install

const listTracks = () =>
  existsSync(MUSIC_DIR) ? readdirSync(MUSIC_DIR).filter((f) => /\.(mp3|ogg|opus|wav|flac|m4a)$/i.test(f)).sort() : []

async function joinRoom(threadId) {
  if (rooms.has(threadId)) return
  lk ??= await import('@livekit/rtc-node')
  const { url, token } = await api('POST', `/live-rooms/${threadId}/join`)
  const room = new lk.Room()
  const entry = { room, connecting: null, source: null, track: null, ready: false, ff: null }
  entry.connecting = room.connect(url, token, { autoSubscribe: false, dynacast: false })
  rooms.set(threadId, entry)
  try {
    await entry.connecting
  } catch (e) {
    rooms.delete(threadId)
    throw e
  }
}

// Called on the room.ready event: Anarchy has now enabled publishing for the bot.
async function publishAudio(threadId) {
  const entry = rooms.get(threadId)
  if (!entry || entry.ready) return
  await entry.connecting
  entry.source = new lk.AudioSource(SAMPLE_RATE, 1)
  entry.track = lk.LocalAudioTrack.createAudioTrack('music', entry.source)
  await entry.room.localParticipant.publishTrack(
    entry.track,
    new lk.TrackPublishOptions({ source: lk.TrackSource.SOURCE_MICROPHONE }),
  )
  entry.ready = true
}

function stopPlayback(entry) {
  entry.ff?.kill()
  entry.ff = null
  entry.source?.clearQueue()
}

async function leaveRoom(threadId, { notifyServer = true } = {}) {
  const entry = rooms.get(threadId)
  if (!entry) return
  rooms.delete(threadId)
  stopPlayback(entry)
  await entry.room.disconnect().catch(() => {})
  if (notifyServer) await api('POST', `/live-rooms/${threadId}/leave`).catch(() => {})
}

// Decode with ffmpeg to 48 kHz mono PCM and feed it to LiveKit in 10 ms frames.
async function playFile(entry, file) {
  stopPlayback(entry)
  const ff = spawn('ffmpeg', ['-v', 'error', '-i', file, '-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', '1', 'pipe:1'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  entry.ff = ff
  let buf = Buffer.alloc(0)
  try {
    for await (const chunk of ff.stdout) {
      buf = Buffer.concat([buf, chunk])
      while (buf.length >= FRAME * 2) {
        const pcm = new Int16Array(FRAME)
        for (let i = 0; i < FRAME; i++) pcm[i] = buf.readInt16LE(i * 2)
        buf = buf.subarray(FRAME * 2)
        await entry.source.captureFrame(new lk.AudioFrame(pcm, SAMPLE_RATE, 1, FRAME))
      }
    }
    if (entry.ff === ff) await entry.source.waitForPlayout()
  } finally {
    if (entry.ff === ff) entry.ff = null
    ff.kill()
  }
}

// Pick from our own folder by number or name prefix. Never a path or URL that a person typed.
function pickTrack(query) {
  const files = listTracks()
  const q = query.trim().toLowerCase()
  if (/^\d+$/.test(q)) return files[Number(q) - 1]
  return files.find((f) => f.toLowerCase().startsWith(q) || f.toLowerCase().includes(q))
}

async function onMessage(ev) {
  const cmd = ev.command
  if (!cmd) return // a community bot only gets commands, mentions and replies; ignore the rest
  const { threadId } = ev
  const replyTo = ev.message.messageId

  switch (cmd.name) {
    case 'help':
      await send(threadId, T.help, { replyTo })
      break
    case 'ping':
      await send(threadId, T.pong, { replyTo, buttons: [{ id: 'again', label: T.again }] })
      break
    case 'dice':
      await send(threadId, String(1 + Math.floor(Math.random() * 6)), { replyTo })
      break
    case 'coin':
      await send(threadId, T.coin(Math.random() < 0.5), { replyTo })
      break
    case 'poll': {
      const question = cmd.text.trim().slice(0, 200)
      if (!question) return void (await send(threadId, T.needQ, { replyTo }))
      const sent = await send(threadId, T.poll(question, 0, 0), {
        buttons: [
          { id: 'yes', label: T.yes },
          { id: 'no', label: T.no },
        ],
      })
      polls.set(sent.message.messageId, { question, votes: new Map() })
      break
    }
    case 'close': {
      if (!STAFF.has(ev.message.author.role ?? -1)) return void (await send(threadId, T.staffOnly, { replyTo }))
      const target = ev.message.replyMessageId
      const poll = target && polls.get(target)
      if (!poll) return void (await send(threadId, T.replyToPoll, { replyTo }))
      const [y, n] = tally(poll)
      // Removing buttons always works; the text only edits during the first 15 minutes.
      await edit(threadId, target, { content: T.closed(poll.question, y, n), removeButtons: true }).catch(async (e) => {
        if (e.code !== 'edit_window_closed') throw e
        await edit(threadId, target, { removeButtons: true })
        await send(threadId, T.closed(poll.question, y, n), { replyTo: target })
      })
      polls.delete(target)
      break
    }
    case 'rooms': {
      const { roomList } = await api('GET', '/live-rooms')
      const text = roomList.length
        ? `${T.rooms}:\n` + roomList.map((r) => `• ${r.title} (${r.participantCount})`).join('\n')
        : T.noRooms
      await send(threadId, text, { replyTo })
      break
    }
    case 'join':
      try {
        await joinRoom(threadId)
        await send(threadId, T.joined, { replyTo })
      } catch (e) {
        await send(threadId, T.joinFail(e.code ?? 'error'), { replyTo })
      }
      break
    case 'leave':
      if (!rooms.has(threadId)) return void (await send(threadId, T.notInRoom, { replyTo }))
      await leaveRoom(threadId)
      await send(threadId, T.left, { replyTo })
      break
    case 'tracks': {
      const files = listTracks()
      await send(
        threadId,
        files.length ? `${T.tracks}:\n` + files.slice(0, 40).map((f, i) => `${i + 1}. ${f.replace(/\.[^.]+$/, '')}`).join('\n') : T.noTracks,
        { replyTo },
      )
      break
    }
    case 'play': {
      const entry = rooms.get(threadId)
      if (!entry) return void (await send(threadId, T.notInRoom, { replyTo }))
      if (!entry.ready) return void (await send(threadId, T.notReady, { replyTo }))
      const file = pickTrack(cmd.text)
      if (!file) return void (await send(threadId, T.noTrack, { replyTo }))
      await send(threadId, T.playing(file.replace(/\.[^.]+$/, '')), { replyTo })
      playFile(entry, join(MUSIC_DIR, file)).catch((e) => console.warn('playback:', e.message))
      break
    }
    case 'stop': {
      const entry = rooms.get(threadId)
      if (!entry) return void (await send(threadId, T.notInRoom, { replyTo }))
      stopPlayback(entry)
      await send(threadId, T.stopped, { replyTo })
      break
    }
  }
}

async function onInteraction(ev) {
  const who = ev.user.nickname ?? T.someone

  if (ev.buttonId === 'again') {
    await send(ev.threadId, T.pongTo(who))
    // Single use: take the button off the message.
    await edit(ev.threadId, ev.messageId, { removeButtons: true }).catch(() => {})
    return
  }

  const poll = polls.get(ev.messageId)
  if (poll && (ev.buttonId === 'yes' || ev.buttonId === 'no')) {
    poll.votes.set(ev.user.uid, ev.buttonId) // one vote per person; tapping again changes it
    const [y, n] = tally(poll)
    await edit(ev.threadId, ev.messageId, { content: T.poll(poll.question, y, n) }).catch((e) => {
      if (e.code !== 'edit_window_closed') throw e
    })
  }
}

async function handle(ev) {
  switch (ev.type) {
    case 'message':
      return onMessage(ev) // not message.edited: that would run an edited command twice
    case 'interaction':
      return onInteraction(ev)
    case 'thread.added':
      return void (await send(ev.threadId, T.hello(ev.thread?.title ?? 'chat')))
    case 'room.ready':
      return void (await publishAudio(ev.threadId))
    case 'room.kicked': // the host removed us (30 min before we can come back) or the room ended
    case 'room.end':
      return void (await leaveRoom(ev.threadId, { notifyServer: false }))
    case 'room.join':
    case 'room.leave':
      return console.log(ev.type, ev.threadId, ev.user?.nickname ?? '')
    default:
      // Unknown or new event types: ignore them (the API promises v1 only grows).
  }
}

// --- Main loop: long polling with a saved cursor ----------------------------

const me = await api('GET', '/me')
console.log(`${me.bot.name} (${me.bot.kind}, ${me.bot.eventsMode}) in ${me.threadList.length} chats`)
if (me.bot.eventsMode !== 'polling') {
  console.error('This bot has a webhook set. Remove it in ACM to receive events by polling.')
  process.exit(1)
}
await api('PATCH', '/me', { status: T.status }).catch((e) => console.warn('status:', e.message))

let after = existsSync(CURSOR_FILE) ? readFileSync(CURSOR_FILE, 'utf8').trim() : ''
for (;;) {
  const t0 = Date.now()
  let page
  try {
    page = await api('GET', `/events?wait=25${after ? `&after=${after}` : ''}`)
  } catch (e) {
    if (e.code === 'invalid_cursor') {
      after = '' // our cursor is ahead of the queue: restart from the newest
      continue
    }
    if (e.status === 401 || e.status === 409) throw e // bad/rotated token, or a webhook was set
    console.warn('poll error:', e.message)
    await sleep(5000)
    continue
  }
  if (page.missed) console.warn('Some events were missed (expired or over the queue cap).')
  for (const ev of page.eventList) {
    await handle(ev).catch((e) => console.warn(`${ev.type} failed:`, e.code ?? e.message))
  }
  after = page.cursor
  writeFileSync(CURSOR_FILE, after) // after handling: a restart neither loses nor repeats events
  if (!page.eventList.length && Date.now() - t0 < 1000) await sleep(1000 + Math.random() * 1000)
                                                    }
  
