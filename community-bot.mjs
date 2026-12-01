// Anarchy Community Bot
// Node.js 20+
// Uses Anarchy long polling. No webhook required.

import {
  existsSync,
  readdirSync,
  readFileSync,
  writeFileSync
} from 'node:fs'

import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'


// Health endpoint and temporary protected Bot ID lookup
createServer(async (req, res) => {
  if (req.url === '/' || req.url === '/health') {
    res.writeHead(200, {
      'Content-Type': 'text/plain'
    })
    return res.end('ok')
  }

  const url = new URL(
    req.url,
    `http://${req.headers.host}`
  )

  if (url.pathname === '/bot-id' && req.method === 'GET') {
    const lookupKey = process.env.BOT_ID_LOOKUP_KEY
    const suppliedKey = url.searchParams.get('key')
    const token = process.env.BOT_TOKEN

    if (!lookupKey || !suppliedKey || suppliedKey !== lookupKey) {
      res.writeHead(403)
      return res.end('Forbidden')
    }

    if (!token) {
      res.writeHead(500)
      return res.end('BOT_TOKEN is missing')
    }

    try {
      const response = await fetch(
        'https://api.anarchyapps.org/bot-api/v1/me',
        {
          headers: {
            Authorization: `Bot ${token}`
          }
        }
      )

      const data = await response.json()

      if (!response.ok) {
        res.writeHead(response.status)
        return res.end('Anarchy API request failed')
      }

      const botId =
        data.bot?.botId ??
        data.bot?.id ??
        data.botId ??
        data.id ??
        null

      res.writeHead(200, {
        'Content-Type': 'application/json'
      })

      return res.end(JSON.stringify({
        botId,
        botProfile: data.bot ?? null
      }, null, 2))

    } catch (error) {
      res.writeHead(500)
      return res.end('Could not retrieve bot ID')
    }
  }

  res.writeHead(404)
  res.end('not found')

}).listen(Number(process.env.PORT) || 3000)


const BASE = 'https://api.anarchyapps.org/bot-api/v1'
const TOKEN = process.env.BOT_TOKEN

if (!TOKEN) {
  console.error('Set BOT_TOKEN first.')
  process.exit(1)
}

const LANG = process.env.BOT_LANG === 'es' ? 'es' : 'en'
const CURSOR_FILE = 'cursor.txt'

// Agent, leader and curator
const STAFF = new Set([100, 101, 102])

const T = {
  en: {
    status: 'Type !help',
    hello: (t) => `Hi ${t}! Type !help to see what I can do.`,
    help: 'Commands: !ping, !dice, !coin, !poll <question>, !close, !rooms, !join, !leave, !tracks, !play <track>, !stop',
    pong: 'pong',
    again: 'Again',
    pongTo: (n) => `pong, ${n}`,
    coin: (heads) => heads ? 'Heads' : 'Tails',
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
    joined: 'Joined the room. Use !play <track> or !tracks.',
    joinFail: (c) => `Could not join (${c}). Use !join inside a live room.`,
    notInRoom: 'I am not in this room. Use !join here first.',
    notReady: 'Still getting permission to speak. Try again shortly.',
    noTracks: 'No tracks found. Put audio files in the music folder.',
    tracks: 'Tracks',
    noTrack: 'Track not found. See !tracks.',
    playing: (n) => `▶️ Playing: ${n}`,
    stopped: '⏹️ Stopped.',
    left: 'Left the room.'
  },

  es: {
    status: 'Escribe !help',
    hello: (t) => `¡Hola, ${t}! Escribe !help para ver los comandos.`,
    help: 'Comandos: !ping, !dice, !coin, !poll <pregunta>, !close, !rooms, !join, !leave, !tracks, !play <pista>, !stop',
    pong: 'pong',
    again: 'Otra vez',
    pongTo: (n) => `pong, ${n}`,
    coin: (heads) => heads ? 'Cara' : 'Cruz',
    needQ: 'Uso: !poll <pregunta>',
    yes: 'Sí',
    no: 'No',
    poll: (q, y, n) => `📊 ${q}\nSí: ${y} · No: ${n}`,
    closed: (q, y, n) => `🔒 Encuesta cerrada: ${q}\nSí: ${y} · No: ${n}`,
    staffOnly: 'Solo el staff puede hacer eso.',
    replyToPoll: 'Responde a la encuesta con !close.',
    noRooms: 'No hay salas en vivo ahora.',
    rooms: 'Salas en vivo',
    someone: 'alguien',
    joined: 'Entré a la sala. Usa !play o !tracks.',
    joinFail: (c) => `No pude entrar (${c}). Usa !join en una sala en vivo.`,
    notInRoom: 'No estoy en esta sala. Usa !join primero.',
    notReady: 'Aún no tengo permiso para hablar. Intenta otra vez.',
    noTracks: 'No hay pistas. Pon archivos en la carpeta music.',
    tracks: 'Pistas',
    noTrack: 'Pista no encontrada. Mira !tracks.',
    playing: (n) => `▶️ Sonando: ${n}`,
    stopped: '⏹️ Detenido.',
    left: 'Salí de la sala.'
  }
}[LANG]

const sleep = (ms) =>
  new Promise(resolve => setTimeout(resolve, ms))

// Stable idempotency keys for event retries
let activeEventId = null
let activeSendIndex = 0

function nextIdempotencyKey() {
  if (!activeEventId) return randomUUID()

  const safeId = String(activeEventId)
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 48)

  return `${safeId}_${activeSendIndex++}`.slice(0, 64)
}

// API client
async function api(method, path, body, extraHeaders = {}) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(BASE + path, {
      method,
      headers: {
        Authorization: `Bot ${TOKEN}`,
        ...(body ? {
          'Content-Type': 'application/json'
        } : {}),
        ...extraHeaders
      },
      body: body ? JSON.stringify(body) : undefined
    })

    const data = await res.json().catch(() => ({}))

    if (res.status === 429 || res.status === 503) {
      await sleep(
        (Number(res.headers.get('retry-after')) || 2) * 1000
      )
      continue
    }

    if (!res.ok) {
      throw Object.assign(
        new Error(
          data['anarchy:message'] || res.statusText
        ),
        {
          status: res.status,
          code: data['anarchy:error'],
          field: data['anarchy:field']
        }
      )
    }

    return data
  }

  throw new Error('Too many retries')
}

// Send message
const send = (threadId, content, { buttons, replyTo } = {}) =>
  api(
    'POST',
    `/threads/${threadId}/messages`,
    {
      content,
      buttons,
      replyMessageId: replyTo
    },
    {
      'Idempotency-Key': nextIdempotencyKey()
    }
  )

// Edit message
const edit = (threadId, messageId, patch) =>
  api(
    'PATCH',
    `/threads/${threadId}/messages/${messageId}`,
    patch
  )

// Polls
const polls = new Map()

const tally = (poll) => {
  const votes = [...poll.votes.values()]

  return [
    votes.filter(v => v === 'yes').length,
    votes.filter(v => v === 'no').length
  ]
}

// Music
const MUSIC_DIR = process.env.MUSIC_DIR ?? './music'

const SAMPLE_RATE = 48000
const FRAME = 480

const rooms = new Map()

let lk

const listTracks = () => {
  try {
    if (!existsSync(MUSIC_DIR)) return []

    const files = readdirSync(MUSIC_DIR, {
      withFileTypes: true
    })

    return files
      .filter(f =>
        f.isFile() &&
        /\.(mp3|ogg|opus|wav|flac|m4a)$/i.test(f.name)
      )
      .map(f => f.name)
      .sort()

  } catch (error) {
    console.error('Music folder error:', error)
    return []
  }
}

// Join live room
async function joinRoom(threadId) {
  if (rooms.has(threadId)) return

  lk ??= await import('@livekit/rtc-node')

  const { url, token } = await api(
    'POST',
    `/live-rooms/${threadId}/join`
  )

  const room = new lk.Room()

  const entry = {
    room,
    connecting: null,
    source: null,
    track: null,
    ready: false,
    ff: null
  }

  entry.connecting = room.connect(
    url,
    token,
    {
      autoSubscribe: false,
      dynacast: false
    }
  )

  rooms.set(threadId, entry)

  try {
    await entry.connecting
  } catch (e) {
    rooms.delete(threadId)
    throw e
  }
}

// Publish audio
async function publishAudio(threadId) {
  const entry = rooms.get(threadId)

  if (!entry || entry.ready) return

  await entry.connecting

  entry.source = new lk.AudioSource(
    SAMPLE_RATE,
    1
  )

  entry.track = lk.LocalAudioTrack.createAudioTrack(
    'music',
    entry.source
  )

  await entry.room.localParticipant.publishTrack(
    entry.track,
    new lk.TrackPublishOptions({
      source: lk.TrackSource.SOURCE_MICROPHONE
    })
  )

  entry.ready = true
}

// Stop playback
function stopPlayback(entry) {
  entry.ff?.kill()
  entry.ff = null
  entry.source?.clearQueue()
}

// Leave room
async function leaveRoom(
  threadId,
  { notifyServer = true } = {}
) {
  const entry = rooms.get(threadId)

  if (!entry) return

  rooms.delete(threadId)

  stopPlayback(entry)

  await entry.room.disconnect().catch(() => {})

  if (notifyServer) {
    await api(
      'POST',
      `/live-rooms/${threadId}/leave`
    ).catch(() => {})
  }
}

// Play audio file
async function playFile(entry, file) {
  stopPlayback(entry)

  const ff = spawn(
    'ffmpeg',
    [
      '-v', 'error',
      '-i', file,
      '-f', 's16le',
      '-ar', String(SAMPLE_RATE),
      '-ac', '1',
      'pipe:1'
    ],
    {
      stdio: ['ignore', 'pipe', 'inherit']
    }
  )

  entry.ff = ff

  let buf = Buffer.alloc(0)

  try {
    for await (const chunk of ff.stdout) {
      buf = Buffer.concat([buf, chunk])

      while (buf.length >= FRAME * 2) {
        const pcm = new Int16Array(FRAME)

        for (let i = 0; i < FRAME; i++) {
          pcm[i] = buf.readInt16LE(i * 2)
        }

        buf = buf.subarray(FRAME * 2)

        await entry.source.captureFrame(
          new lk.AudioFrame(
            pcm,
            SAMPLE_RATE,
            1,
            FRAME
          )
        )
      }
    }

    if (entry.ff === ff) {
      await entry.source.waitForPlayout()
    }
  } finally {
    if (entry.ff === ff) {
      entry.ff = null
    }

    ff.kill()
  }
}

// Find track by name or number
function pickTrack(query) {
  const files = listTracks()

  const q = query.trim().toLowerCase()

  if (/^\d+$/.test(q)) {
    return files[Number(q) - 1]
  }

  return files.find(
    f =>
      f.toLowerCase().startsWith(q) ||
      f.toLowerCase().includes(q)
  )
}

// Handle commands
async function onMessage(ev) {
  const cmd = ev.command

  if (!cmd) return

  const { threadId } = ev
  const replyTo = ev.message.messageId

  switch (cmd.name) {

    case 'help':
      await send(threadId, HELP_TEXT, { replyTo })
      break

    case 'ping':
      await send(
        threadId,
        T.pong,
        {
          replyTo,
          buttons: [
            {
              id: 'again',
              label: T.again
            }
          ]
        }
      )
      break

    case 'dice':
      await send(
        threadId,
        String(1 + Math.floor(Math.random() * 6)),
        { replyTo }
      )
      break

    case 'coin':
      await send(
        threadId,
        T.coin(Math.random() < 0.5),
        { replyTo }
      )
      break

    case 'poll': {
      const question = cmd.text.trim().slice(0, 200)

      if (!question) {
        return void await send(
          threadId,
          T.needQ,
          { replyTo }
        )
      }

      const sent = await send(
        threadId,
        T.poll(question, 0, 0),
        {
          buttons: [
            {
              id: 'yes',
              label: T.yes
            },
            {
              id: 'no',
              label: T.no
            }
          ]
        }
      )

      polls.set(
        sent.message.messageId,
        {
          question,
          votes: new Map()
        }
      )

      break
    }

    case 'close': {
      if (!STAFF.has(ev.message.author.role ?? -1)) {
        return void await send(
          threadId,
          T.staffOnly,
          { replyTo }
        )
      }

      const target = ev.message.replyMessageId
      const poll = target && polls.get(target)

      if (!poll) {
        return void await send(
          threadId,
          T.replyToPoll,
          { replyTo }
        )
      }

      const [y, n] = tally(poll)

      await edit(
        threadId,
        target,
        {
          content: T.closed(poll.question, y, n),
          removeButtons: true
        }
      ).catch(async e => {
        if (e.code !== 'edit_window_closed') throw e

        await edit(
          threadId,
          target,
          { removeButtons: true }
        )

        await send(
          threadId,
          T.closed(poll.question, y, n),
          { replyTo: target }
        )
      })

      polls.delete(target)
      break
    }

    case 'rooms': {
      const { roomList } = await api(
        'GET',
        '/live-rooms'
      )

      const message = roomList.length
        ? `${T.rooms}:\n` +
          roomList
            .map(
              r => `• ${r.title} (${r.participantCount})`
            )
            .join('\n')
        : T.noRooms

      await send(threadId, message, { replyTo })
      break
    }

    case 'join':
      try {
        await joinRoom(threadId)

        await send(
          threadId,
          T.joined,
          { replyTo }
        )
      } catch (e) {
        await send(
          threadId,
          T.joinFail(e.code ?? 'error'),
          { replyTo }
        )
      }
      break

    case 'leave':
      if (!rooms.has(threadId)) {
        return void await send(
          threadId,
          T.notInRoom,
          { replyTo }
        )
      }

      await leaveRoom(threadId)

      await send(
        threadId,
        T.left,
        { replyTo }
      )
      break

    case 'tracks': {
      const files = listTracks()

      const message = files.length
        ? `${T.tracks}:\n` +
          files
            .slice(0, 40)
            .map(
              (f, i) =>
                `${i + 1}. ${f.replace(/\.[^.]+$/, '')}`
            )
            .join('\n')
        : T.noTracks

      await send(threadId, message, { replyTo })
      break
    }

    case 'play': {
      const entry = rooms.get(threadId)

      if (!entry) {
        return void await send(
          threadId,
          T.notInRoom,
          { replyTo }
        )
      }

      if (!entry.ready) {
        return void await send(
          threadId,
          T.notReady,
          { replyTo }
        )
      }

      const file = pickTrack(cmd.text)

      if (!file) {
        return void await send(
          threadId,
          T.noTrack,
          { replyTo }
        )
      }

      await send(
        threadId,
        T.playing(file.replace(/\.[^.]+$/, '')),
        { replyTo }
      )

      playFile(
        entry,
        join(MUSIC_DIR, file)
      ).catch(
        e => console.warn('playback:', e.message)
      )

      break
    }

    case 'stop': {
      const entry = rooms.get(threadId)

      if (!entry) {
        return void await send(
          threadId,
          T.notInRoom,
          { replyTo }
        )
      }

      stopPlayback(entry)

      await send(
        threadId,
        T.stopped,
        { replyTo }
      )

      break
    }
  }
}

// Handle buttons
async function onInteraction(ev) {
  const who = ev.user.nickname ?? T.someone

  if (ev.buttonId === 'again') {
    await send(
      ev.threadId,
      T.pongTo(who)
    )

    await edit(
      ev.threadId,
      ev.messageId,
      { removeButtons: true }
    ).catch(() => {})

    return
  }

  const poll = polls.get(ev.messageId)

  if (
    poll &&
    (ev.buttonId === 'yes' || ev.buttonId === 'no')
  ) {
    poll.votes.set(
      ev.user.uid,
      ev.buttonId
    )

    const [y, n] = tally(poll)

    await edit(
      ev.threadId,
      ev.messageId,
      {
        content: T.poll(poll.question, y, n)
      }
    ).catch(async e => {
      if (e.code !== 'edit_window_closed') throw e

      await edit(
        ev.threadId,
        ev.messageId,
        { removeButtons: true }
      )

      await send(
        ev.threadId,
        T.poll(poll.question, y, n),
        { replyTo: ev.messageId }
      )
    })
  }
}

// Main event handler
async function handle(ev) {
  switch (ev.type) {

    case 'message':
      return onMessage(ev)

    case 'interaction':
      return onInteraction(ev)

    case 'thread.added':
      return void await send(
        ev.threadId,
        T.hello(
          ev.thread?.title ?? 'chat'
        ).replaceAll('!', PREFIX)
      )

    case 'room.ready':
      return void await publishAudio(ev.threadId)

    case 'room.kicked':
    case 'room.end':
      return void await leaveRoom(
        ev.threadId,
        { notifyServer: false }
      )

    case 'room.join':
    case 'room.leave':
      console.log(
        ev.type,
        ev.threadId,
        ev.user?.nickname ?? ''
      )
      break

    default:
      break
  }
}

// Initialize bot
const me = await api('GET', '/me')

const PREFIX = me.bot.commandPrefix || '!'

const HELP_TEXT = T.help.replaceAll('!', PREFIX)
const STATUS_TEXT = T.status.replaceAll('!', PREFIX)

console.log(
  `${me.bot.name} (${me.bot.kind}, ${me.bot.eventsMode}, prefix ${PREFIX}) in ${me.threadList.length} chats`
)

if (me.bot.eventsMode !== 'polling') {
  console.error(
    'This bot has a webhook set. Remove it in ACM to receive events by polling.'
  )

  process.exit(1)
}

await api(
  'PATCH',
  '/me',
  { status: STATUS_TEXT }
).catch(
  e => console.warn('status:', e.message)
)

// Start polling
let after = existsSync(CURSOR_FILE)
  ? readFileSync(CURSOR_FILE, 'utf8').trim()
  : '0'

for (;;) {
  const t0 = Date.now()

  let page

  try {
    page = await api(
      'GET',
      `/events?wait=25${after ? `&after=${after}` : ''}`
    )
  } catch (e) {

    if (e.code === 'invalid_cursor') {
      after = ''
      continue
    }

    if (e.status === 401 || e.status === 409) {
      throw e
    }

    console.warn('poll error:', e.message)

    await sleep(5000)
    continue
  }

  if (page.missed) {
    console.warn(
      'Some events were missed.'
    )
  }

  let pageFailed = false

  for (const ev of page.eventList ?? []) {
    activeEventId = ev.eventId ?? randomUUID()
    activeSendIndex = 0

    try {
      await handle(ev)
    } catch (e) {
      console.warn(
        `${ev.type} failed:`,
        e.code ?? e.message
      )

      pageFailed = true
      break
    } finally {
      activeEventId = null
      activeSendIndex = 0
    }
  }

  if (pageFailed) {
    await sleep(3000)
    continue
  }

  after = page.cursor

  writeFileSync(
    CURSOR_FILE,
    after
  )

  if (
    !(page.eventList ?? []).length &&
    Date.now() - t0 < 1000
  ) {
    await sleep(
      1000 + Math.random() * 1000
    )
  }
  }
