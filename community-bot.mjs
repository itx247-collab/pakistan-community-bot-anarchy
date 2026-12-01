
// Noor — Anarchy Community Bot
// Node.js 20+
// Long polling — webhook must remain empty.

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

// --------------------------------------------------
// CONFIGURATION
// --------------------------------------------------

const BASE = 'https://api.anarchyapps.org/bot-api/v1'
const TOKEN = process.env.BOT_TOKEN
const LANG = process.env.BOT_LANG === 'es' ? 'es' : 'en'
const PORT = Number(process.env.PORT) || 3000
const CURSOR_FILE = 'cursor.txt'
const MUSIC_DIR = process.env.MUSIC_DIR || './music'

if (!TOKEN) {
  console.error('ERROR: Set BOT_TOKEN in Render environment variables.')
  process.exit(1)
}

// Agent, leader and curator
const STAFF = new Set([100, 101, 102])

const sleep = ms =>
  new Promise(resolve => setTimeout(resolve, ms))

// --------------------------------------------------
// HEALTH CHECK + PROTECTED BOT ID
// --------------------------------------------------

createServer(async (req, res) => {
  if (req.url === '/' || req.url === '/health') {
    res.writeHead(200, {
      'Content-Type': 'text/plain'
    })
    return res.end('Noor is online')
  }

  let url

  try {
    url = new URL(req.url, `http://${req.headers.host}`)
  } catch {
    res.writeHead(400)
    return res.end('Bad request')
  }

  if (url.pathname === '/bot-id' && req.method === 'GET') {
    const lookupKey = process.env.BOT_ID_LOOKUP_KEY
    const suppliedKey = url.searchParams.get('key')

    if (!lookupKey || suppliedKey !== lookupKey) {
      res.writeHead(403)
      return res.end('Forbidden')
    }

    try {
      const response = await fetch(`${BASE}/me`, {
        headers: {
          Authorization: `Bot ${TOKEN}`
        }
      })

      const data = await response.json().catch(() => ({}))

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
      console.error('Bot ID lookup failed:', error.message)
      res.writeHead(500)
      return res.end('Could not retrieve bot ID')
    }
  }

  res.writeHead(404)
  res.end('Not found')

}).listen(PORT, '0.0.0.0', () => {
  console.log(`Health server listening on port ${PORT}`)
})

// --------------------------------------------------
// LANGUAGE
// --------------------------------------------------

const translations = {
  en: {
    status: 'Type !help',
    hello: t => `Hi ${t}! Type !help to see what I can do.`,
    help: 'Commands: !help, !ping, !dice, !coin, !poll <question>, !close, !rooms, !join, !leave, !tracks, !play <track>, !stop',
    pong: 'pong',
    again: 'Again',
    pongTo: n => `pong, ${n}`,
    coin: heads => heads ? 'Heads' : 'Tails',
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
    joinFail: c => `Could not join (${c}). Use !join inside a live room.`,
    notInRoom: 'I am not in this room. Use !join here first.',
    notReady: 'Still getting permission to speak. Try again shortly.',
    noTracks: 'No tracks found. Put audio files in the music folder.',
    tracks: 'Tracks',
    noTrack: 'Track not found. See !tracks.',
    playing: n => `▶️ Playing: ${n}`,
    stopped: '⏹️ Stopped.',
    left: 'Left the room.'
  },

  es: {
    status: 'Escribe !help',
    hello: t => `¡Hola, ${t}! Escribe !help para ver los comandos.`,
    help: 'Comandos: !help, !ping, !dice, !coin, !poll <pregunta>, !close, !rooms, !join, !leave, !tracks, !play <pista>, !stop',
    pong: 'pong',
    again: 'Otra vez',
    pongTo: n => `pong, ${n}`,
    coin: heads => heads ? 'Cara' : 'Cruz',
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
    joinFail: c => `No pude entrar (${c}). Usa !join en una sala en vivo.`,
    notInRoom: 'No estoy en esta sala. Usa !join primero.',
    notReady: 'Aún no tengo permiso para hablar. Intenta otra vez.',
    noTracks: 'No hay pistas. Pon archivos en la carpeta music.',
    tracks: 'Pistas',
    noTrack: 'Pista no encontrada. Mira !tracks.',
    playing: n => `▶️ Sonando: ${n}`,
    stopped: '⏹️ Detenido.',
    left: 'Salí de la sala.'
  }
}

const T = translations[LANG]

// --------------------------------------------------
// EVENT IDS AND IDEMPOTENCY
// --------------------------------------------------

let activeEventId = null
let activeSendIndex = 0

function nextIdempotencyKey() {
  if (!activeEventId) {
    return randomUUID()
  }

  const safeId = String(activeEventId)
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 48)

  return `${safeId}_${activeSendIndex++}`.slice(0, 64)
}

// --------------------------------------------------
// API CLIENT WITH DIAGNOSTICS
// --------------------------------------------------

async function api(method, path, body, extraHeaders = {}) {
  const request = `${method} ${path}`

  for (let attempt = 0; attempt < 4; attempt++) {
    let res

    try {
      res = await fetch(BASE + path, {
        method,
        headers: {
          Authorization: `Bot ${TOKEN}`,
          ...(body !== undefined && body !== null
            ? { 'Content-Type': 'application/json' }
            : {}),
          ...extraHeaders
        },
        body: body !== undefined && body !== null
          ? JSON.stringify(body)
          : undefined
      })
    } catch (error) {
      throw Object.assign(
        new Error(`Network error: ${error.message}`),
        { request }
      )
    }

    const raw = await res.text()

    let data = {}

    try {
      data = raw ? JSON.parse(raw) : {}
    } catch {
      data = { rawResponse: raw.slice(0, 1000) }
    }

    if (res.status === 429 || res.status === 503) {
      if (attempt < 3) {
        const delay =
          Number(res.headers.get('retry-after')) || 2

        console.warn(
          `API retry ${attempt + 1}/4: ${request}, HTTP ${res.status}`
        )

        await sleep(delay * 1000)
        continue
      }
    }

    if (!res.ok) {
      throw Object.assign(
        new Error(
          data['anarchy:message'] ||
          data.message ||
          res.statusText ||
          'API request failed'
        ),
        {
          status: res.status,
          code: data['anarchy:error'],
          field: data['anarchy:field'],
          details: data,
          request
        }
      )
    }

    return data
  }

  throw Object.assign(
    new Error('Too many API retries'),
    { request }
  )
}

// --------------------------------------------------
// MESSAGE FUNCTIONS
// --------------------------------------------------

async function send(threadId, content, options = {}) {
  if (!threadId) {
    throw new Error('Cannot send message: threadId is missing')
  }

  const body = { content }

  if (options.buttons) {
    body.buttons = options.buttons
  }

  if (options.replyTo) {
    body.replyMessageId = options.replyTo
  }

  return api(
    'POST',
    `/threads/${encodeURIComponent(threadId)}/messages`,
    body,
    {
      'Idempotency-Key': nextIdempotencyKey()
    }
  )
}

async function edit(threadId, messageId, patch) {
  return api(
    'PATCH',
    `/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}`,
    patch
  )
}

// --------------------------------------------------
// POLLS
// --------------------------------------------------

const polls = new Map()

function tally(poll) {
  const votes = [...poll.votes.values()]

  return [
    votes.filter(v => v === 'yes').length,
    votes.filter(v => v === 'no').length
  ]
}

// --------------------------------------------------
// MUSIC CONFIGURATION
// --------------------------------------------------

const SAMPLE_RATE = 48000
const FRAME = 480

const rooms = new Map()

let lk

function listTracks() {
  try {
    if (!existsSync(MUSIC_DIR)) {
      return []
    }

    return readdirSync(MUSIC_DIR, {
      withFileTypes: true
    })
      .filter(file =>
        file.isFile() &&
        /\.(mp3|ogg|opus|wav|flac|m4a)$/i.test(file.name)
      )
      .map(file => file.name)
      .sort()

  } catch (error) {
    console.error('Music folder error:', error.message)
    return []
  }
}

// --------------------------------------------------
// JOIN LIVE ROOM
// --------------------------------------------------

async function joinRoom(threadId) {
  if (rooms.has(threadId)) {
    return
  }

  lk ??= await import('@livekit/rtc-node')

  const result = await api(
    'POST',
    `/live-rooms/${encodeURIComponent(threadId)}/join`
  )

  if (!result.url || !result.token) {
    throw new Error('Live room response did not contain URL and token')
  }

  const room = new lk.Room()

  const entry = {
    room,
    connecting: null,
    source: null,
    track: null,
    ready: false,
    ff: null
  }

  rooms.set(threadId, entry)

  try {
    entry.connecting = room.connect(
      result.url,
      result.token,
      {
        autoSubscribe: false,
        dynacast: false
      }
    )

    await entry.connecting

  } catch (error) {
    rooms.delete(threadId)
    throw error
  }
}

// --------------------------------------------------
// PUBLISH AUDIO
// --------------------------------------------------

async function publishAudio(threadId) {
  const entry = rooms.get(threadId)

  if (!entry || entry.ready) {
    return
  }

  await entry.connecting

  entry.source = new lk.AudioSource(
    SAMPLE_RATE,
    1
  )

  entry.track = lk.LocalAudioTrack.createAudioTrack(
    'music',
    entry.source
  )

  const publishOptions = new lk.TrackPublishOptions()
  publishOptions.source = lk.TrackSource.SOURCE_MICROPHONE

  await entry.room.localParticipant.publishTrack(
    entry.track,
    publishOptions
  )

  entry.ready = true

  console.log('Audio ready in room:', threadId)
}

// --------------------------------------------------
// STOP PLAYBACK
// --------------------------------------------------

function stopPlayback(entry) {
  if (!entry) return

  entry.ff?.kill()
  entry.ff = null

  entry.source?.clearQueue()
}

// --------------------------------------------------
// LEAVE ROOM
// --------------------------------------------------

async function leaveRoom(
  threadId,
  { notifyServer = true } = {}
) {
  const entry = rooms.get(threadId)

  if (!entry) {
    return
  }

  rooms.delete(threadId)

  stopPlayback(entry)

  await entry.room.disconnect().catch(() => {})

  if (notifyServer) {
    await api(
      'POST',
      `/live-rooms/${encodeURIComponent(threadId)}/leave`
    ).catch(error => {
      console.warn('Leave room API error:', error.message)
    })
  }
}

// --------------------------------------------------
// PLAY AUDIO FILE
// --------------------------------------------------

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
      if (entry.ff !== ff) break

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

// --------------------------------------------------
// FIND TRACK
// --------------------------------------------------

function pickTrack(query = '') {
  const files = listTracks()
  const q = String(query).trim().toLowerCase()

  if (!q) return undefined

  if (/^\d+$/.test(q)) {
    return files[Number(q) - 1]
  }

  return files.find(file =>
    file.toLowerCase().startsWith(q) ||
    file.toLowerCase().includes(q)
  )
}

// --------------------------------------------------
// COMMAND HANDLER
// --------------------------------------------------

async function onMessage(ev) {
  const cmd = ev.command

  if (!cmd) return

  const threadId = ev.threadId
  const replyTo = ev.message?.messageId

  if (!threadId) {
    throw new Error('Message event is missing threadId')
  }

  const command = String(cmd.name || '').toLowerCase()
  const commandText = String(cmd.text || '')

  switch (command) {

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
      const question = commandText.trim().slice(0, 200)

      if (!question) {
        await send(threadId, T.needQ, { replyTo })
        break
      }

      const sent = await send(
        threadId,
        T.poll(question, 0, 0),
        {
          buttons: [
            { id: 'yes', label: T.yes },
            { id: 'no', label: T.no }
          ]
        }
      )

      const messageId = sent.message?.messageId

      if (!messageId) {
        console.error('Poll message response:', sent)
        throw new Error('Poll was sent but message ID was missing')
      }

      polls.set(messageId, {
        question,
        votes: new Map()
      })

      break
    }

    case 'close': {
      const role = ev.message?.author?.role ?? -1

      if (!STAFF.has(role)) {
        await send(threadId, T.staffOnly, { replyTo })
        break
      }

      const target = ev.message?.replyMessageId
      const poll = target && polls.get(target)

      if (!poll) {
        await send(threadId, T.replyToPoll, { replyTo })
        break
      }

      const [yes, no] = tally(poll)

      await edit(
        threadId,
        target,
        {
          content: T.closed(poll.question, yes, no),
          removeButtons: true
        }
      ).catch(async error => {
        if (error.code !== 'edit_window_closed') {
          throw error
        }

        await edit(
          threadId,
          target,
          { removeButtons: true }
        )

        await send(
          threadId,
          T.closed(poll.question, yes, no),
          { replyTo: target }
        )
      })

      polls.delete(target)
      break
    }

    case 'rooms': {
      const result = await api('GET', '/live-rooms')
      const roomList = result.roomList ?? []

      const message = roomList.length
        ? `${T.rooms}:\n` +
          roomList.map(
            room => `• ${room.title} (${room.participantCount})`
          ).join('\n')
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

      } catch (error) {
        console.error('Join room failed:', error)

        await send(
          threadId,
          T.joinFail(error.code || error.message || 'error'),
          { replyTo }
        )
      }
      break

    case 'leave':
      if (!rooms.has(threadId)) {
        await send(threadId, T.notInRoom, { replyTo })
        break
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
          files.slice(0, 40).map(
            (file, index) =>
              `${index + 1}. ${file.replace(/\.[^.]+$/, '')}`
          ).join('\n')
        : T.noTracks

      await send(threadId, message, { replyTo })
      break
    }

    case 'play': {
      const entry = rooms.get(threadId)

      if (!entry) {
        await send(threadId, T.notInRoom, { replyTo })
        break
      }

      if (!entry.ready) {
        await send(threadId, T.notReady, { replyTo })
        break
      }

      const file = pickTrack(commandText)

      if (!file) {
        await send(threadId, T.noTrack, { replyTo })
        break
      }

      await send(
        threadId,
        T.playing(file.replace(/\.[^.]+$/, '')),
        { replyTo }
      )

      playFile(
        entry,
        join(MUSIC_DIR, file)
      ).catch(error => {
        console.error('Playback failed:', error.message)
      })

      break
    }

    case 'stop': {
      const entry = rooms.get(threadId)

      if (!entry) {
        await send(threadId, T.notInRoom, { replyTo })
        break
      }

      stopPlayback(entry)

      await send(
        threadId,
        T.stopped,
        { replyTo }
      )

      break
    }

    default:
      break
  }
}

// --------------------------------------------------
// BUTTON INTERACTIONS
// --------------------------------------------------

async function onInteraction(ev) {
  const who = ev.user?.nickname ?? T.someone

  if (ev.buttonId === 'again') {
    await send(
      ev.threadId,
      T.pongTo(who)
    )

    await edit(
      ev.threadId,
      ev.messageId,
      { removeButtons: true }
    ).catch(error => {
      console.warn('Button cleanup failed:', error.message)
    })

    return
  }

  const poll = polls.get(ev.messageId)

  if (
    poll &&
    (ev.buttonId === 'yes' || ev.buttonId === 'no')
  ) {
    const userId = ev.user?.uid

    if (!userId) {
      throw new Error('Poll interaction is missing user ID')
    }

    poll.votes.set(userId, ev.buttonId)

    const [yes, no] = tally(poll)

    await edit(
      ev.threadId,
      ev.messageId,
      {
        content: T.poll(poll.question, yes, no)
      }
    ).catch(async error => {
      if (error.code !== 'edit_window_closed') {
        throw error
      }

      await edit(
        ev.threadId,
        ev.messageId,
        { removeButtons: true }
      )

      await send(
        ev.threadId,
        T.poll(poll.question, yes, no),
        { replyTo: ev.messageId }
      )
    })
  }
}

// --------------------------------------------------
// MAIN EVENT HANDLER
// --------------------------------------------------

async function handle(ev) {
  switch (ev.type) {

    case 'message':
      return onMessage(ev)

    case 'interaction':
      return onInteraction(ev)

    case 'thread.added': {
      if (!ev.threadId) {
        throw new Error('thread.added event is missing threadId')
      }

      const title = ev.thread?.title ?? 'chat'

      return send(
        ev.threadId,
        T.hello(title).replaceAll('!', PREFIX)
      )
    }

    case 'room.ready':
      return publishAudio(ev.threadId)

    case 'room.kicked':
    case 'room.end':
      return leaveRoom(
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

// --------------------------------------------------
// ERROR REPORTING
// --------------------------------------------------

function logEventError(ev, error) {
  console.error(
    `EVENT FAILED: ${ev.type}`,
    {
      message: error.message,
      status: error.status,
      code: error.code,
      field: error.field,
      request: error.request,
      details: error.details
    }
  )
}

// --------------------------------------------------
// INITIALIZE BOT
// --------------------------------------------------

const me = await api('GET', '/me')

if (!me.bot) {
  console.error('Anarchy API did not return bot information.')
  process.exit(1)
}

const PREFIX = me.bot.commandPrefix || '!'

const HELP_TEXT = T.help.replaceAll('!', PREFIX)
const STATUS_TEXT = T.status.replaceAll('!', PREFIX)

console.log(
  `${me.bot.name} (${me.bot.kind}, ${me.bot.eventsMode}, prefix ${PREFIX}) in ${(me.threadList ?? []).length} chats`
)

if (me.bot.eventsMode !== 'polling') {
  console.error(
    'This bot has a webhook configured. Remove the webhook in Anarchy Developer settings before using polling.'
  )

  process.exit(1)
}

// Set bot status
try {
  await api(
    'PATCH',
    '/me',
    { status: STATUS_TEXT }
  )

  console.log('Bot status updated.')

} catch (error) {
  console.warn('Status update failed:', {
    message: error.message,
    status: error.status,
    code: error.code,
    details: error.details
  })
}

// --------------------------------------------------
// MAIN POLLING LOOP
// --------------------------------------------------

let after = ''

// Restore the last saved cursor after restart.
if (existsSync(CURSOR_FILE)) {
  after = readFileSync(CURSOR_FILE, 'utf8').trim()
}

console.log('Noor polling started.')

for (;;) {
  let page

  try {
    page = await api(
      'GET',
      `/events?wait=25${after ? `&after=${encodeURIComponent(after)}` : ''}`
    )

  } catch (error) {
    if (error.code === 'invalid_cursor') {
      console.warn('Invalid cursor. Resetting cursor.')
      after = ''

      try {
        writeFileSync(CURSOR_FILE, '')
      } catch (saveError) {
        console.error('Could not reset cursor:', saveError.message)
      }

      continue
    }

    if (error.status === 401 || error.status === 409) {
      console.error('Authentication or bot conflict:', error)
      process.exit(1)
    }

    console.error('Polling request failed:', {
      message: error.message,
      status: error.status,
      code: error.code,
      request: error.request,
      details: error.details
    })

    await sleep(5000)
    continue
  }

  if (page.missed) {
    console.warn('Anarchy reports that some events were missed.')
  }

  const events = page.eventList ?? []

  for (const ev of events) {
    activeEventId = ev.eventId ?? randomUUID()
    activeSendIndex = 0

    try {
      await handle(ev)
    } catch (error) {
      logEventError(ev, error)

      // Continue polling even if one event fails.
    } finally {
      activeEventId = null
      activeSendIndex = 0
    }
  }

  // Save cursor after processing the page.
  if (page.cursor) {
    after = page.cursor

    try {
      writeFileSync(CURSOR_FILE, after)
    } catch (error) {
      console.error('Could not save polling cursor:', error.message)
    }
  }

  if (!events.length) {
    await sleep(500)
  }
}
