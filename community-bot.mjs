// Pakistan Community Bot — Anarchy polling + AI + online music + LiveKit.
// Node 22+. Requires: openai, @livekit/rtc-node, yt-dlp and ffmpeg.
// Anarchy bot must use polling mode; leave webhook URL empty.

import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import OpenAI from 'openai'
import { Readable } from 'node:stream'

// ----------------------------- CONFIG ---------------------------------------
const API_BASE = 'https://api.anarchyapps.org/bot-api/v1'
const TOKEN = process.env.BOT_TOKEN
const OPENAI_API_KEY = process.env.OPENAI_API_KEY
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-4.1-mini'
const PREFIX = '!'
const CURSOR_FILE = 'cursor.txt'
const PORT = Number(process.env.PORT) || 10000
const STAFF_ROLES = new Set([100, 101, 102])
const SAMPLE_RATE = 48000
const CHANNELS = 1
const FRAME_SAMPLES = 480
const MAX_AI_TURNS = 10

if (!TOKEN) throw new Error('BOT_TOKEN is missing from Render environment variables.')

const openai = OPENAI_API_KEY ? new OpenAI({ apiKey: OPENAI_API_KEY }) : null

// Single health server. No Express app or duplicate listen() calls.
createServer((req, res) => {
  if (req.url === '/health' || req.url === '/') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ status: 'online', bot: 'Pakistan Community Bot' }))
    return
  }
  res.writeHead(404)
  res.end('Not found')
}).listen(PORT, '0.0.0.0', () => console.log(`Health server listening on ${PORT}`))

// ----------------------------- STATE ----------------------------------------
const polls = new Map()
const aiMemory = new Map()
const voiceRooms = new Map()
const musicStates = new Map()
let livekit = null

const TEXT = {
  someone: 'someone',
  help: [
    '🤖 **Pakistan Community Bot**',
    '!help — Show commands',
    '!ping — Check bot response',
    '!dice — Roll a dice',
    '!coin — Flip a coin',
    '!ai question — Ask AI',
    '!resetai — Clear your AI chat memory',
    '!poll question — Create a poll',
    '!close — Close a poll (reply to its message; staff only)',
    '!rooms — List live rooms',
    '!join / !leave — Join or leave voice',
    '!play song — Search and play online music',
    '!skip — Skip current song',
    '!stop — Stop music and clear queue',
    '!queue — Show upcoming songs',
    '!random — Turn on random music',
    '!random off — Turn random music off'
  ].join('\n'),
  hello: (title) => `🇵🇰 Welcome to ${title || 'Pakistan Community'}!\nFrom the land of ancient civilizations and rich culture to the spirit of a united community — glad to have you here. Type !help to see what I can do.`,
  playing: (title) => `🎵 Now playing: ${title}`,
  queued: (title) => `➕ Added to queue: ${title}`,
  noMatch: 'I could not find a close match for that song. Try the song title and artist.',
  notInRoom: 'I am not connected to this voice room. Type !join in this room first.',
  notReady: 'I joined, but voice is not ready yet. Try again in a few seconds.',
  stopped: '⏹️ Playback stopped and queue cleared.',
  skipped: '⏭️ Skipped.',
  randomOn: '🔀 Random music is on. I will keep finding songs until you turn it off.',
  randomOff: 'Random music is off.',
  noQueue: 'The music queue is empty.',
  noAI: 'AI is not configured. Add OPENAI_API_KEY to Render environment variables.',
  aiError: 'AI is temporarily unavailable. Please try again.'
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

// ----------------------------- ANARCHY API ----------------------------------
async function api(method, path, body, extraHeaders = {}) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        Authorization: `Bot ${TOKEN}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...extraHeaders
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    })

    const raw = await response.text()
    let data = {}
    try { data = raw ? JSON.parse(raw) : {} } catch { data = { raw } }

    if (response.status === 429 || response.status === 503) {
      await sleep((Number(response.headers.get('retry-after')) || 2) * 1000)
      continue
    }
    if (!response.ok) {
      throw Object.assign(new Error(data['anarchy:message'] || response.statusText || raw), {
        status: response.status,
        code: data['anarchy:error'],
        field: data['anarchy:field']
      })
    }
    return data
  }
  throw new Error('Anarchy API retry limit reached.')
}

async function send(threadId, content, options = {}) {
  const body = { content }
  if (options.buttons) body.buttons = options.buttons
  if (options.replyTo) body.replyMessageId = options.replyTo
  return api('POST', `/threads/${encodeURIComponent(threadId)}/messages`, body, {
    'Idempotency-Key': randomUUID()
  })
}

async function editMessage(threadId, messageId, patch) {
  return api('PATCH', `/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}`, patch)
}

// ----------------------------- SMALL HELPERS -------------------------------
function getMusicState(threadId) {
  if (!musicStates.has(threadId)) {
    musicStates.set(threadId, { queue: [], randomMode: false, running: false, current: null, stopRequested: false })
  }
  return musicStates.get(threadId)
}

function cleanText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim()
}

function isStaff(ev) {
  const role = ev.message?.author?.role
  return STAFF_ROLES.has(role)
}

function getUserId(ev) {
  return String(ev.message?.author?.uid ?? ev.message?.author?.id ?? ev.user?.uid ?? 'unknown')
}

// ----------------------------- AI -------------------------------------------
async function askAI(threadId, userId, question) {
  if (!openai) return TEXT.noAI
  const key = `${threadId}:${userId}`
  const history = aiMemory.get(key) || []
  const input = [...history, { role: 'user', content: question }].slice(-MAX_AI_TURNS)

  try {
    const result = await openai.responses.create({
      model: OPENAI_MODEL,
      instructions: 'You are the friendly AI assistant for Pakistan Community. Be helpful, accurate, concise and natural. Default to English. Use Urdu or Roman Urdu when the user asks. Do not claim to be a human or an official Anarchy representative.',
      input
    })
    const answer = cleanText(result.output_text) || 'Sorry, I could not generate an answer.'
    aiMemory.set(key, [...input, { role: 'assistant', content: answer }].slice(-MAX_AI_TURNS))
    return answer
  } catch (error) {
    console.error('OpenAI request failed:', error.message)
    return TEXT.aiError
  }
}

// ----------------------------- YT-DLP SEARCH -------------------------------
function runProcess(command, args, { timeoutMs = 45000, maxOutput = 8_000_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let finished = false
    const timer = setTimeout(() => {
      if (!finished) child.kill('SIGKILL')
    }, timeoutMs)

    child.stdout.on('data', chunk => {
      stdout += chunk.toString()
      if (stdout.length > maxOutput) child.kill('SIGKILL')
    })
    child.stderr.on('data', chunk => { stderr += chunk.toString() })
    child.on('error', error => {
      finished = true
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', code => {
      finished = true
      clearTimeout(timer)
      if (code === 0) resolve(stdout)
      else reject(new Error((stderr || `Process exited with code ${code}`).slice(-1200)))
    })
  })
}

function normalizeTitle(value) {
  return cleanText(value).toLowerCase()
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*official[^)]*\)/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b(official|video|audio|lyrics|lyric|4k|hd|remaster|visualizer|music)\b/g, ' ')
    .replace(/\s+/g, ' ').trim()
}

function titleScore(request, candidate) {
  const a = normalizeTitle(request).split(' ').filter(Boolean)
  const b = new Set(normalizeTitle(candidate).split(' ').filter(Boolean))
  if (!a.length || !b.size) return 0
  const matches = a.filter(word => b.has(word)).length
  return matches / a.length
}
async function searchOnlineTrack(query) {
  const q = cleanText(query).slice(0, 180)
  if (!q) return null
  const raw = await runProcess('yt-dlp', [
    '--dump-single-json', '--skip-download', '--no-warnings', '--no-playlist',
    `ytsearch8:${q}`
  ])
  const result = JSON.parse(raw)
  const entries = Array.isArray(result.entries) ? result.entries.filter(Boolean) : [result]
  if (!entries.length) return null

  const ranked = entries.map(item => ({
    item,
    score: titleScore(q, item.title || '')
  })).sort((a, b) => b.score - a.score)

  // Reject clearly unrelated results rather than confidently playing a wrong song.
  const best = ranked[0]
  if (!best || best.score < 0.34) return null
  const item = best.item
  const url = item.webpage_url || item.original_url || (item.id ? `https://www.youtube.com/watch?v=${item.id}` : null)
  if (!url) return null
  return {
    title: cleanText(item.title) || q,
    url,
    duration: Number(item.duration) || 0,
    score: best.score
  }
}

async function findRandomTrack() {
  const topics = [
    'popular Pakistani songs', 'popular Punjabi songs', 'popular Urdu songs',
    'classic Bollywood songs', 'popular Coke Studio songs', 'popular international pop songs',
    'popular qawwali songs', 'popular soft music songs'
  ]
  const topic = topics[Math.floor(Math.random() * topics.length)]
  const raw = await runProcess('yt-dlp', [
    '--dump-single-json', '--skip-download', '--no-warnings', '--no-playlist',
    `ytsearch10:${topic}`
  ])
  const result = JSON.parse(raw)
  const entries = (result.entries || []).filter(item => item?.webpage_url || item?.id)
  if (!entries.length) return null
  const item = entries[Math.floor(Math.random() * entries.length)]
  return {
    title: cleanText(item.title) || topic,
    url: item.webpage_url || `https://www.youtube.com/watch?v=${item.id}`,
    duration: Number(item.duration) || 0
  }
}

// ----------------------------- LIVEKIT --------------------------------------
async function joinRoom(threadId) {
  if (voiceRooms.has(threadId)) return
  livekit ||= await import('@livekit/rtc-node')
  const permit = await api('POST', `/live-rooms/${encodeURIComponent(threadId)}/join`)
  if (!permit.url || !permit.token) throw new Error('LiveKit join response did not include URL and token.')

  const room = new livekit.Room()
  const entry = { room, connecting: null, source: null, track: null, ready: false, yt: null, ff: null }
  voiceRooms.set(threadId, entry)
  entry.connecting = room.connect(permit.url, permit.token, { autoSubscribe: false, dynacast: false })
  try {
    await entry.connecting
  } catch (error) {
    voiceRooms.delete(threadId)
    throw error
  }
}

async function publishAudio(threadId) {
  const entry = voiceRooms.get(threadId)
  if (!entry || entry.ready) return
  await entry.connecting
  entry.source = new livekit.AudioSource(SAMPLE_RATE, CHANNELS)
  entry.track = livekit.LocalAudioTrack.createAudioTrack('music', entry.source)
  await entry.room.localParticipant.publishTrack(
    entry.track,
    new livekit.TrackPublishOptions({ source: livekit.TrackSource.SOURCE_MICROPHONE })
  )
  entry.ready = true
  console.log(`Audio ready in room: ${threadId}`)
}

function stopCurrentAudio(entry) {
  entry.yt?.kill('SIGKILL')
  entry.ff?.kill('SIGKILL')
  entry.yt = null
  entry.ff = null
  entry.source?.clearQueue()
}

async function leaveRoom(threadId, notifyServer = true) {
  const entry = voiceRooms.get(threadId)
  if (!entry) return
  voiceRooms.delete(threadId)
  stopCurrentAudio(entry)
  await entry.room.disconnect().catch(() => {})
  if (notifyServer) await api('POST', `/live-rooms/${encodeURIComponent(threadId)}/leave`).catch(() => {})
}

function playStream(entry, track, state) {
  return new Promise((resolve, reject) => {
    if (!entry.ready || !entry.source) return reject(new Error('LiveKit audio source is not ready.'))

    const yt = spawn('yt-dlp', [
      '--no-warnings', '--no-playlist', '-f', 'bestaudio/best', '-o', '-', track.url
    ], { stdio: ['ignore', 'pipe', 'pipe'] })
    const ff = spawn('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0',
      '-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', String(CHANNELS), 'pipe:1'
    ], { stdio: ['pipe', 'pipe', 'pipe'] })

    entry.yt = yt
    entry.ff = ff
    yt.stdout.pipe(ff.stdin)

    let stderr = ''
    ff.stderr.on('data', chunk => { stderr += chunk.toString() })
    yt.stderr.on('data', chunk => { stderr += chunk.toString() })

    let buffer = Buffer.alloc(0)
    let settled = false
    const finish = error => {
      if (settled) return
      settled = true
      if (entry.yt === yt) entry.yt = null
      if (entry.ff === ff) entry.ff = null
      yt.kill('SIGKILL')
      ff.kill('SIGKILL')
      if (error) reject(error)
      else resolve()
    }

    ff.stdout.on('data', async chunk => {
      ff.stdout.pause()
      try {
        buffer = Buffer.concat([buffer, chunk])
        while (buffer.length >= FRAME_SAMPLES * 2 && !state.stopRequested) {
          const pcm = new Int16Array(FRAME_SAMPLES)
          for (let i = 0; i < FRAME_SAMPLES; i++) pcm[i] = buffer.readInt16LE(i * 2)
          buffer = buffer.subarray(FRAME_SAMPLES * 2)
          await entry.source.captureFrame(new livekit.AudioFrame(pcm, SAMPLE_RATE, CHANNELS, FRAME_SAMPLES))
        }
      } catch (error) {
        finish(error)
      } finally {
        ff.stdout.resume()
      }
    })

    ff.on('error', finish)
    yt.on('error', finish)
    ff.on('close', async code => {
      if (settled) return
      if (state.stopRequested) return finish()
      if (code !== 0) return finish(new Error(stderr.slice(-1000) || `ffmpeg exited ${code}`))
      try {
        await entry.source.waitForPlayout()
        finish()
      } catch (error) { finish(error) }
    })
    yt.on('close', code => {
      if (!settled && code !== 0 && !state.stopRequested) {
        // ffmpeg will also close; this catches a failed source download promptly.
        finish(new Error(stderr.slice(-1000) || `yt-dlp exited ${code}`))
      }
    })
  })
}

// ----------------------------- MUSIC QUEUE ----------------------------------
async function pumpMusic(threadId) {
  const state = getMusicState(threadId)
  if (state.running) return
  state.running = true

  try {
    while (voiceRooms.has(threadId)) {
      const entry = voiceRooms.get(threadId)
      if (!entry?.ready) break
      let track = state.queue.shift()

      if (!track && state.randomMode) {
        try {
          track = await findRandomTrack()
          if (track) await send(threadId, `🔀 Random pick: ${track.title}`)
        } catch (error) {
          console.warn('Random search failed:', error.message)
          await sleep(2500)
        }
      }

      if (!track) break
      state.current = track
      state.stopRequested = false
      await send(threadId, TEXT.playing(track.title))

      try {
        await playStream(entry, track, state)
      } catch (error) {
        if (!state.stopRequested) {
          console.warn('Music playback failed:', error.message)
          await send(threadId, 'Could not play that result. I will move to the next song.')
        }
      }
      state.current = null
      if (state.stopRequested) break
    }
  } finally {
    state.running = false
    state.current = null
    if (state.queue.length && voiceRooms.get(threadId)?.ready) {
      queueMicrotask(() => pumpMusic(threadId).catch(error => console.warn('Queue error:', error.message)))
    }
  }
}

async function queueSong(threadId, query) {
    const room = voiceRooms.get(threadId)
  if (!room) throw new Error(TEXT.notInRoom)
  if (!room.ready) throw new Error(TEXT.notReady)
  const track = await searchOnlineTrack(query)
  if (!track) throw new Error(TEXT.noMatch)
  const state = getMusicState(threadId)
  state.queue.push(track)
  if (!state.running && !state.current) {
    queueMicrotask(() => pumpMusic(threadId).catch(error => console.warn('Queue start failed:', error.message)))
  }
  return track
}

// ----------------------------- POLLS ----------------------------------------
function pollCounts(poll) {
  const values = [...poll.votes.values()]
  return [values.filter(value => value === 'yes').length, values.filter(value => value === 'no').length]
}

function pollText(question, yes, no, closed = false) {
  return `${closed ? '🔒 Poll closed' : '📊 Poll'}: ${question}\n👍 Yes: ${yes} · 👎 No: ${no}`
}

// ----------------------------- COMMANDS -------------------------------------
async function onMessage(ev) {
  const command = ev.command
  if (!command) return

  const threadId = String(ev.threadId)
  const message = ev.message || {}
  const replyTo = message.messageId
  const args = cleanText(command.text)
  const name = String(command.name || '').toLowerCase()

  switch (name) {
    case 'help':
      await send(threadId, TEXT.help, { replyTo })
      break
    case 'ping':
      await send(threadId, '🏓 Pong!', { replyTo, buttons: [{ id: 'again', label: 'Again' }] })
      break
    case 'dice':
      await send(threadId, `🎲 ${1 + Math.floor(Math.random() * 6)}`, { replyTo })
      break
    case 'coin':
      await send(threadId, Math.random() < 0.5 ? '🪙 Heads!' : '🪙 Tails!', { replyTo })
      break
    case 'ai': {
      if (!args) return void (await send(threadId, 'Usage: !ai your question', { replyTo }))
      const answer = await askAI(threadId, getUserId(ev), args)
      await send(threadId, answer, { replyTo })
      break
    }
    case 'resetai':
      aiMemory.delete(`${threadId}:${getUserId(ev)}`)
      await send(threadId, 'AI conversation memory cleared for you in this chat.', { replyTo })
      break
    case 'poll': {
      if (!args) return void (await send(threadId, 'Usage: !poll your question', { replyTo }))
      const question = args.slice(0, 220)
      const sent = await send(threadId, pollText(question, 0, 0), {
        buttons: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }]
      })
      const messageId = sent.message?.messageId
      if (messageId) polls.set(messageId, { question, votes: new Map(), closed: false })
      break
    }
    case 'close': {
      if (!isStaff(ev)) return void (await send(threadId, 'Only community staff can close polls.', { replyTo }))
      const targetId = message.replyMessageId
      const poll = targetId && polls.get(targetId)
      if (!poll || poll.closed) return void (await send(threadId, 'Reply to an open poll message with !close.', { replyTo }))
      poll.closed = true
      const [yes, no] = pollCounts(poll)
      await editMessage(threadId, targetId, { content: pollText(poll.question, yes, no, true), removeButtons: true })
        .catch(async error => {
          if (error.code !== 'edit_window_closed') throw error
          await editMessage(threadId, targetId, { removeButtons: true })
          await send(threadId, pollText(poll.question, yes, no, true), { replyTo: targetId })
        })
      polls.delete(targetId)
      break
    }
    case 'rooms': {
      const result = await api('GET', '/live-rooms')
      const list = result.roomList || []
      await send(threadId, list.length
        ? `🔴 Live rooms:\n${list.map(room => `• ${room.title} (${room.participantCount ?? 0} people)`).join('\n')}`
        : 'No live rooms right now.', { replyTo })
      break
    }
    case 'join':
      try {
        await joinRoom(threadId)
        await send(threadId, 'Joined the voice room. I will be ready to play when Anarchy grants voice permission.', { replyTo })
      } catch (error) {
        await send(threadId, `Could not join this room: ${error.code || error.message}`, { replyTo })
      }
      break
    case 'leave':
      if (!voiceRooms.has(threadId)) return void (await send(threadId, TEXT.notInRoom, { replyTo }))
      await leaveRoom(threadId)
      await send(threadId, 'Left the voice room.', { replyTo })
      break
    case 'play':
      if (!args) return void (await send(threadId, 'Usage: !play song name', { replyTo }))
      try {
        const track = await queueSong(threadId, args)
        await send(threadId, TEXT.queued(track.title), { replyTo })
      } catch (error) {
        await send(threadId, error.message || 'Music search failed.', { replyTo })
      }
      break
    case 'skip': {
      const state = getMusicState(threadId)
      const entry = voiceRooms.get(threadId)
      if (!entry || !state.current) return void (await send(threadId, 'Nothing is playing right now.', { replyTo }))
      state.stopRequested = true
      stopCurrentAudio(entry)
      await send(threadId, TEXT.skipped, { replyTo })
      break
    }
    case 'stop': {
      const state = getMusicState(threadId)
      const entry = voiceRooms.get(threadId)
      state.queue = []
      state.randomMode = false
      state.stopRequested = true
      if (entry) stopCurrentAudio(entry)
      await send(threadId, TEXT.stopped, { replyTo })
      break
    }
    case 'queue': {
      const state = getMusicState(threadId)
      const lines = []
      if (state.current) lines.push(`▶️ ${state.current.title}`)
      state.queue.slice(0, 15).forEach((track, index) => lines.push(`${index + 1}. ${track.title}`))
      if (state.randomMode) lines.push('🔀 Random mode: ON')
      await send(threadId, lines.length ? `🎶 Music queue:\n${lines.join('\n')}` : TEXT.noQueue, { replyTo })
      break
    }
    case 'random': {
      const state = getMusicState(threadId)
      if (args.toLowerCase() === 'off') {
        state.randomMode = false
        await send(threadId, TEXT.randomOff, { replyTo })
      } else {
        if (!voiceRooms.has(threadId)) return void (await send(threadId, TEXT.notInRoom, { replyTo }))
        if (!voiceRooms.get(threadId).ready) return void (await send(threadId, TEXT.notReady, { replyTo }))
        state.randomMode = true
        await send(threadId, TEXT.randomOn, { replyTo })
        if (!state.running && !state.current) {
          queueMicrotask(() => pumpMusic(threadId).catch(error => console.warn('Random mode failed:', error.message)))
        }
      }
      break
    }
    default:
      break
  }
}
// ----------------------------- BUTTONS / EVENTS ----------------------------
async function onInteraction(ev) {
  if (ev.buttonId === 'again') {
    await send(String(ev.threadId), `🏓 Pong, ${ev.user?.nickname || TEXT.someone}!`)
    await editMessage(String(ev.threadId), ev.messageId, { removeButtons: true }).catch(() => {})
    return
  }

  const poll = polls.get(ev.messageId)
  if (poll && !poll.closed && (ev.buttonId === 'yes' || ev.buttonId === 'no')) {
    const uid = String(ev.user?.uid ?? ev.user?.id ?? 'unknown')
    poll.votes.set(uid, ev.buttonId)
    const [yes, no] = pollCounts(poll)
    await editMessage(String(ev.threadId), ev.messageId, { content: pollText(poll.question, yes, no) }).catch(error => {
      if (error.code !== 'edit_window_closed') throw error
    })
  }
}

async function handleEvent(ev) {
  switch (ev.type) {
    case 'message':
      return onMessage(ev)
    case 'interaction':
      return onInteraction(ev)
    case 'thread.added':
      return send(String(ev.threadId), TEXT.hello(ev.thread?.title || 'Pakistan Community'))
    case 'room.ready':
      return publishAudio(String(ev.threadId))
    case 'room.kicked':
    case 'room.end':
      await leaveRoom(String(ev.threadId), false)
      return
    default:
      return
  }
}

// ----------------------------- START / POLLING ------------------------------
const me = await api('GET', '/me')
console.log(`Connected as ${me.bot?.name || 'community bot'} (${me.bot?.kind || 'unknown'}, ${me.bot?.eventsMode || 'unknown'}) in ${me.threadList?.length ?? 0} chats`)
if (me.bot?.eventsMode !== 'polling') {
  throw new Error('Bot is not in polling mode. Clear the webhook URL in Anarchy bot settings.')
}
await api('PATCH', '/me', { status: 'Type !help | AI, music and community commands' })
  .catch(error => console.warn('Could not update bot status:', error.message))

let cursor = existsSync(CURSOR_FILE) ? readFileSync(CURSOR_FILE, 'utf8').trim() : ''
console.log('Bot polling started.')

for (;;) {
  const startedAt = Date.now()
  let page
  try {
    page = await api('GET', `/events?wait=25${cursor ? `&after=${encodeURIComponent(cursor)}` : ''}`)
  } catch (error) {
    if (error.code === 'invalid_cursor') {
      cursor = ''
      continue
    }
    if (error.status === 401 || error.status === 409) throw error
    console.warn('Polling error:', error.code || error.message)
    await sleep(4000)
    continue
  }

  if (page.missed) console.warn('Anarchy reports missed/expired events.')
  for (const event of page.eventList || []) {
    try {
      await handleEvent(event)
    } catch (error) {
      console.warn(`${event.type} handler error:`, error.code || error.message)
    }
  }

  if (page.cursor) {
    cursor = page.cursor
    writeFileSync(CURSOR_FILE, cursor)
  }
  if (!(page.eventList || []).length && Date.now() - startedAt < 1000) await sleep(1000)
}
