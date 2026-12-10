// Noor — Pakistan Community Bot for Anarchy Apps
// Node.js 22+, polling mode only. SoundCloud search/playback uses yt-dlp; YouTube search is not enabled.

import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { Readable } from 'node:stream'
import OpenAI from 'openai'

// ----------------------------- CONFIG ---------------------------------------
const API_BASE = 'https://api.anarchyapps.org/bot-api/v1'
const TOKEN = process.env.BOT_TOKEN
const OPENAI_API_KEY = process.env.OPENAI_API_KEY
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-4.1-mini'
const AUDIUS_API_KEY = process.env.AUDIUS_API_KEY || ''
const JAMENDO_CLIENT_ID = process.env.JAMENDO_CLIENT_ID || ''
const PREFIX = '!'
const PORT = Number(process.env.PORT) || 10000
const STAFF_ROLES = new Set([100, 101, 102])
const SAMPLE_RATE = 48000
const CHANNELS = 1
const FRAME_SAMPLES = 480
const MAX_AI_TURNS = 10
const AI_COOLDOWN_MS = 6000
const CURSOR_FILE = 'cursor.txt'

if (!TOKEN) throw new Error('BOT_TOKEN is missing from Render environment variables.')

const openai = OPENAI_API_KEY ? new OpenAI({ apiKey: OPENAI_API_KEY }) : null
let livekit = null
let cursor = ''

const polls = new Map()
const aiMemory = new Map()
const aiCooldowns = new Map()
const voiceRooms = new Map()
const musicStates = new Map()

const TEXT = {
  someone: 'someone',
  help: 'Commands: !help, !ping, !dice, !coin, !ai <question>, !resetai, !poll <question>, !close, !rooms, !join, !leave, !play <song>, !skip, !stop, !queue, !random, !random off',
  pong: '🏓 Pong!',
  again: 'Again',
  needQ: 'Please add a poll question. Example: !poll Which song should we play?',
  poll: q => `📊 **Poll:** ${q}\nVote using the buttons below.`,
  closed: '🔒 This poll has been closed.',
  rooms: '🎙️ Live rooms',
  noRooms: 'No live rooms are currently listed.',
  notInRoom: 'No voice room is connected. Use !join first.',
  notReady: 'The voice room is still connecting. Please try again shortly.',
  joined: '🎙️ Noor joined the live room.',
  left: 'Noor left the live room.',
  joinFail: e => `Could not join this room: ${e}`,
  needSong: 'Usage: !play <song name>',
  searching: q => `🔎 Searching music sources for: ${q}`,
  playing: q => `▶️ Now playing: ${q}`,
  queued: q => `➕ Added to queue: ${q}`,
  queueEmpty: 'The music queue is empty.',
  queueTitle: '🎵 Music queue',
  skipped: '⏭️ Skipped the current track.',
  stopped: '⏹️ Playback stopped and the queue was cleared.',
  noMatch: 'I could not find a close playable match on SoundCloud, Audius, Jamendo, or Internet Archive.',
  randomOn: '🔀 Random music is on. Noor will keep finding tracks when the queue is empty.',
  randomOff: 'Random music is off.',
  aiUnavailable: 'AI is not configured. Add OPENAI_API_KEY in Render.',
  aiNeedQuestion: 'Usage: !ai <your question>',
  aiThinking: '🤖 Noor is thinking...',
  aiError: 'Sorry, I could not get an AI response right now.',
  aiReset: 'Your AI conversation context has been reset.'
}

const HELP_TEXT = TEXT.help

// ----------------------------- HEALTH SERVER --------------------------------
createServer((req, res) => {
  if (req.url === '/' || req.url === '/health' || req.url === '/healthz') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, bot: 'Noor', status: 'online' }))
    return
  }
  res.writeHead(404)
  res.end('Not found')
}).listen(PORT, '0.0.0.0', () => console.log(`Health server listening on ${PORT}`))

// ----------------------------- HELPERS --------------------------------------
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const cleanText = value => String(value ?? '').replace(/\s+/g, ' ').trim()

async function api(method, path, body = null, extraHeaders = {}) {
  const url = `${API_BASE}${path}`
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bot ${TOKEN}`,
        ...(body !== null ? { 'content-type': 'application/json' } : {}),
        ...extraHeaders
      },
      body: body !== null ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(35000)
    })

    const raw = await response.text()
    let data = {}
    try { data = raw ? JSON.parse(raw) : {} } catch { data = { raw } }

    if ((response.status === 429 || response.status === 503) && attempt < 3) {
      const retry = Number(response.headers.get('retry-after'))
      await sleep(Number.isFinite(retry) && retry > 0 ? retry * 1000 : 1200 * (attempt + 1))
      continue
    }

    if (!response.ok) {
      const error = new Error(data['anarchy:message'] || data.message || data.error || `Anarchy API HTTP ${response.status}`)
      error.status = response.status
      error.code = data['anarchy:error'] || data.code || 'api_error'
      error.field = data.field
      error.details = data
      error.request = `${method} ${path}`
      throw error
    }
    return data
  }
  throw new Error('Anarchy API request failed after retries.')
}

async function send(threadId, content, options = {}) {
  const body = { content: String(content) }
  if (Array.isArray(options.buttons) && options.buttons.length) body.buttons = options.buttons
  if (options.replyTo) body.replyMessageId = options.replyTo
  return api(
    'POST',
    `/threads/${encodeURIComponent(threadId)}/messages`,
    body,
    { 'Idempotency-Key': randomUUID() }
  )
}

async function editMessage(threadId, messageId, patch) {
  return api(
    'PATCH',
    `/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}`,
    patch
  )
}

function getUserId(ev) {
  return ev.user?.uid || ev.message?.author?.uid || ev.message?.author?.id || 'unknown'
}

function getMusicState(threadId) {
  if (!musicStates.has(threadId)) {
    musicStates.set(threadId, {
      queue: [], randomMode: false, running: false, current: null,
      stopRequested: false, skipRequested: false
    })
  }
  return musicStates.get(threadId)
}

function isStaff(ev) {
  return STAFF_ROLES.has(Number(ev.message?.author?.role))
}

// ----------------------------- AI -------------------------------------------
async function askNoorAI(threadId, userId, question) {
  if (!openai) throw new Error('OPENAI_NOT_CONFIGURED')
  const key = `${threadId}:${userId}`
  const history = aiMemory.get(key) || []
  const input = [
    { role: 'system', content: 'You are Noor, a friendly and helpful assistant in Pakistan Community. Reply in English by default. If the user writes in Urdu or Roman Urdu, reply in that language. Be concise, respectful, and useful. Do not claim to perform actions you cannot perform.' },
    ...history,
    { role: 'user', content: question }
  ]
  const result = await openai.responses.create({ model: OPENAI_MODEL, input, max_output_tokens: 450 })
  const answer = cleanText(result.output_text) || 'I could not prepare a response.'
  const updated = [...history, { role: 'user', content: question }, { role: 'assistant', content: answer }]
  aiMemory.set(key, updated.slice(-MAX_AI_TURNS * 2))
  return answer
}
// ----------------------------- MUSIC SEARCH ---------------------------------
const AUDIUS_BASE = 'https://api.audius.co/v1'

async function providerJson(url, headers = {}) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(16000) })
  if (!response.ok) throw new Error(`Provider HTTP ${response.status}`)
  return response.json()
}

function normalizeTitle(value) {
  return String(value || '').toLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function titleScore(query, title) {
  const q = normalizeTitle(query).split(/\s+/).filter(Boolean)
  const t = normalizeTitle(title).split(/\s+/).filter(Boolean)
  if (!q.length || !t.length) return 0
  const set = new Set(t)
  const hits = q.filter(word => set.has(word)).length
  const coverage = hits / q.length
  const precision = hits / Math.max(1, t.length)
  const contains = normalizeTitle(title).includes(normalizeTitle(query)) ? 0.25 : 0
  return Math.min(1, coverage * 0.72 + precision * 0.18 + contains)
}

function makeTrack(title, url, duration, score, source, headers = {}) {
  if (!title || !url) return null
  return { title: cleanText(title), url, duration: Number(duration) || 0, score, source, headers }
}

function runProcess(command, args, timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = '', stderr = '', settled = false
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
    child.stdout.on('data', chunk => { stdout += chunk.toString(); if (stdout.length > 8_000_000) child.kill('SIGKILL') })
    child.stderr.on('data', chunk => { stderr += chunk.toString() })
    child.on('error', error => { if (settled) return; settled = true; clearTimeout(timer); reject(error) })
    child.on('close', code => { if (settled) return; settled = true; clearTimeout(timer); code === 0 ? resolve(stdout.trim()) : reject(new Error((stderr || `Process exited ${code}`).slice(-1200))) })
  })
}

async function searchSoundCloud(query) {
  const raw = await runProcess('yt-dlp', [
    '--dump-single-json', '--skip-download', '--no-warnings', '--no-playlist',
    `scsearch5:${query}`
  ])
  const result = JSON.parse(raw)
  const entries = Array.isArray(result.entries) ? result.entries.filter(Boolean) : [result]
  return entries.filter(item => item.title && (item.webpage_url || item.url)) .map(item => {
    const title = item.uploader ? `${item.title} — ${item.uploader}` : item.title
    return makeTrack(title, item.webpage_url || item.url, item.duration, titleScore(query, title), 'SoundCloud')
  }).filter(Boolean)
}

async function searchAudius(query) {
  const url = new URL(`${AUDIUS_BASE}/tracks/search`)
  url.searchParams.set('query', query)
  url.searchParams.set('limit', '20')
  url.searchParams.set('app_name', 'NoorCommunityBot')
  const headers = AUDIUS_API_KEY ? { 'x-api-key': AUDIUS_API_KEY } : {}
  const result = await providerJson(url, headers)
  return (result.data || []).filter(t => t.id && t.title && t.is_streamable !== false).map(t => {
    const artist = t.user?.name || ''
    const title = artist ? `${t.title} — ${artist}` : t.title
    return makeTrack(title, `${AUDIUS_BASE}/tracks/${encodeURIComponent(t.id)}/stream?app_name=NoorCommunityBot`, t.duration, titleScore(query, title), 'Audius', headers)
  }).filter(Boolean)
}

async function searchJamendo(query) {
  if (!JAMENDO_CLIENT_ID) return []
  const url = new URL('https://api.jamendo.com/v3.0/tracks/')
  url.searchParams.set('client_id', JAMENDO_CLIENT_ID)
  url.searchParams.set('format', 'json')
  url.searchParams.set('limit', '20')
  url.searchParams.set('namesearch', query)
  url.searchParams.set('audioformat', 'mp31')
  const result = await providerJson(url)
  return (result.results || []).filter(t => t.audio && t.name).map(t => {
    const title = t.artist_name ? `${t.name} — ${t.artist_name}` : t.name
    return makeTrack(title, t.audio, t.duration, titleScore(query, title), 'Jamendo')
  }).filter(Boolean)
}

async function searchInternetArchive(query) {
  const url = new URL('https://archive.org/advancedsearch.php')
  url.searchParams.set('q', `(${query}) AND mediatype:audio`)
  url.searchParams.append('fl[]', 'identifier')
  url.searchParams.append('fl[]', 'title')
  url.searchParams.set('rows', '8')
  url.searchParams.set('output', 'json')
  const result = await providerJson(url)
  const docs = result.response?.docs || []
  const lookups = await Promise.allSettled(docs.map(async doc => {
    if (!doc.identifier) return null
    const meta = await providerJson(`https://archive.org/metadata/${encodeURIComponent(doc.identifier)}`)
    const license = String(meta.metadata?.licenseurl || '').toLowerCase()
    if (!license.includes('creativecommons.org') && !license.includes('publicdomain')) return null
    const file = (meta.files || []).find(f => /\.(mp3|ogg|flac|m4a|wav)$/i.test(f.name || '') && f.source !== 'metadata' && Number(f.size || 0) > 0)
    if (!file) return null
    const title = meta.metadata?.title || doc.title || doc.identifier
    return makeTrack(title, `https://archive.org/download/${encodeURIComponent(doc.identifier)}/${encodeURIComponent(file.name)}`, 0, titleScore(query, title), 'Internet Archive')
  }))
  return lookups.filter(x => x.status === 'fulfilled' && x.value).map(x => x.value)
}

async function searchOnlineTrack(query) {
  const q = cleanText(query).slice(0, 180)
  if (!q) return null
  const providers = [
    ['SoundCloud', () => searchSoundCloud(q)],
    ['Audius', () => searchAudius(q)],
    ['Jamendo', () => searchJamendo(q)],
    ['Internet Archive', () => searchInternetArchive(q)]
  ]
  const candidates = []
  for (const [name, search] of providers) {
    try {
      console.log(`Searching ${name}: ${q}`)
      candidates.push(...await search())
    } catch (error) {
      console.warn(`${name} search failed:`, error.message)
    }
  }
  candidates.sort((a, b) => b.score - a.score)
  const best = candidates[0]
  if (!best || best.score < 0.38) return null
  console.log(`Selected ${best.source}: ${best.title}; score=${best.score.toFixed(2)}`)
  return best
}

async function findRandomTrack() {
  const topics = ['Pakistani music', 'Punjabi music', 'Urdu music', 'Coke Studio', 'qawwali', 'Bollywood instrumental', 'international pop', 'relaxing instrumental']
  const topic = topics[Math.floor(Math.random() * topics.length)]
  const providers = [
    () => searchSoundCloud(topic),
    () => searchAudius(topic),
    () => searchJamendo(topic),
    () => searchInternetArchive(topic)
  ]
  for (const search of providers) {
    try {
      const tracks = await search()
      if (tracks.length) return tracks[Math.floor(Math.random() * tracks.length)]
    } catch (error) {
      console.warn('Random music provider failed:', error.message)
    }
  }
  return null
    }
// ----------------------------- LIVEKIT --------------------------------------
async function joinRoom(threadId) {
  if (voiceRooms.has(threadId)) return
  livekit ||= await import('@livekit/rtc-node')
  const permit = await api('POST', `/live-rooms/${encodeURIComponent(threadId)}/join`)
  if (!permit.url || !permit.token) throw new Error('LiveKit join response did not include URL and token.')
  const room = new livekit.Room()
  const entry = { room, connecting: null, source: null, track: null, ready: false, audioAbort: null, ff: null }
  voiceRooms.set(threadId, entry)
  entry.connecting = room.connect(permit.url, permit.token, { autoSubscribe: false, dynacast: false })
  try { await entry.connecting } catch (error) { voiceRooms.delete(threadId); throw error }
}

async function publishAudio(threadId) {
  const entry = voiceRooms.get(threadId)
  if (!entry || entry.ready) return
  await entry.connecting
  entry.source = new livekit.AudioSource(SAMPLE_RATE, CHANNELS)
  entry.track = livekit.LocalAudioTrack.createAudioTrack('music', entry.source)
  await entry.room.localParticipant.publishTrack(entry.track, new livekit.TrackPublishOptions({ source: livekit.TrackSource.SOURCE_MICROPHONE }))
  entry.ready = true
  console.log(`Audio ready in room: ${threadId}`)
}

function stopCurrentAudio(entry) {
  entry.audioAbort?.abort()
  entry.audioAbort = null
  entry.ff?.kill('SIGKILL')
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
  return new Promise(async (resolve, reject) => {
    if (!entry.ready || !entry.source) return reject(new Error('LiveKit audio source is not ready.'))
    const controller = new AbortController()
    entry.audioAbort = controller
    let ff = null
    let stream = null
    let buffer = Buffer.alloc(0)
    let settled = false
    const finish = error => {
      if (settled) return
      settled = true
      controller.abort()
      if (entry.audioAbort === controller) entry.audioAbort = null
      if (entry.ff === ff) entry.ff = null
      stream?.destroy()
      ff?.kill('SIGKILL')
      if (error) reject(error); else resolve()
    }
    try {
      let audioUrl = track.url
      if (track.source === 'SoundCloud') {
        audioUrl = await runProcess('yt-dlp', ['--no-warnings', '--no-playlist', '-f', 'bestaudio/best', '-g', track.url])
        audioUrl = audioUrl.split('\n')[0].trim()
        if (!audioUrl) throw new Error('yt-dlp could not resolve this SoundCloud track')
      }
      const response = await fetch(audioUrl, { headers: track.headers || {}, signal: controller.signal, redirect: 'follow' })
      if (!response.ok || !response.body) throw new Error(`Audio source HTTP ${response.status}`)
      if (state.stopRequested || state.skipRequested) return finish()
      ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', String(CHANNELS), 'pipe:1'], { stdio: ['pipe', 'pipe', 'pipe'] })
      entry.ff = ff
      let stderr = ''
      ff.stderr.on('data', chunk => { stderr += chunk.toString() })
      stream = Readable.fromWeb(response.body)
      stream.on('error', error => { if (!state.stopRequested && !state.skipRequested) finish(error) })
      stream.pipe(ff.stdin)
      ff.stdin.on('error', error => { if (!state.stopRequested && !state.skipRequested) finish(error) })
      ff.stdout.on('data', async chunk => {
        if (settled) return
        ff.stdout.pause()
        try {
          buffer = Buffer.concat([buffer, chunk])
          while (buffer.length >= FRAME_SAMPLES * 2 && !state.stopRequested && !state.skipRequested && !settled) {
            const pcm = new Int16Array(FRAME_SAMPLES)
            for (let i = 0; i < FRAME_SAMPLES; i++) pcm[i] = buffer.readInt16LE(i * 2)
            buffer = buffer.subarray(FRAME_SAMPLES * 2)
            await entry.source.captureFrame(new livekit.AudioFrame(pcm, SAMPLE_RATE, CHANNELS, FRAME_SAMPLES))
          }
        } catch (error) { finish(error) }
        finally { if (!settled) ff.stdout.resume() }
      })
      ff.on('error', finish)
      ff.on('close', async code => {
        if (settled) return
        if (state.stopRequested || state.skipRequested) return finish()
        if (code !== 0) return finish(new Error(stderr.slice(-900) || `ffmpeg exited ${code}`))
        try { await entry.source.waitForPlayout(); finish() } catch (error) { finish(error) }
      })
    } catch (error) {
      if (state.stopRequested || state.skipRequested || error.name === 'AbortError') finish()
      else finish(error)
    }
  })
}

// ----------------------------- MUSIC QUEUE ----------------------------------
async function pumpMusic(threadId) {
  const state = getMusicState(threadId)
  if (state.running) return
  state.running = true
  try {
    while (voiceRooms.has(threadId) && voiceRooms.get(threadId)?.ready) {
      let track = state.queue.shift()
      if (!track && state.randomMode) {
        try {
          track = await findRandomTrack()
          if (track) await send(threadId, `🔀 Random pick: ${track.title} (${track.source})`)
          else await sleep(7000)
        } catch (error) {
          console.warn('Random search failed:', error.message)
          await sleep(7000)
        }
      }
      if (!track) break
      state.current = track
      state.stopRequested = false
      state.skipRequested = false
      await send(threadId, `${TEXT.playing(track.title)}\nSource: ${track.source}`)
      try { await playStream(voiceRooms.get(threadId), track, state) }
      catch (error) {
        if (!state.stopRequested && !state.skipRequested) {
          console.warn('Music playback failed:', error.message)
          await send(threadId, 'Could not play that audio. Moving to the next track.')
        }
      }
      state.current = null
      if (state.stopRequested) break
      state.skipRequested = false
    }
  } finally {
    state.running = false
    state.current = null
    if (state.queue.length && voiceRooms.get(threadId)?.ready) {
      queueMicrotask(() => pumpMusic(threadId).catch(e => console.warn('Queue error:', e.message)))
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
  if (!state.running) queueMicrotask(() => pumpMusic(threadId).catch(e => console.warn('Queue start failed:', e.message)))
  return track
}

// ----------------------------- POLLS ----------------------------------------
function pollCounts(poll) {
  let yes = 0, no = 0
  for (const value of poll.votes.values()) value === 'yes' ? yes++ : no++
  return { yes, no }
}

async function closePoll(threadId, messageId) {
  const poll = polls.get(messageId)
  if (!poll) return false
  poll.closed = true
  const { yes, no } = pollCounts(poll)
  const content = `📊 Poll closed: ${poll.question}\n👍 Yes: ${yes}\n👎 No: ${no}`
  try { await editMessage(threadId, messageId, { content, removeButtons: true }) }
  catch (error) {
    if (error.code !== 'edit_window_closed') throw error
    await editMessage(threadId, messageId, { removeButtons: true }).catch(() => {})
    await send(threadId, content)
  }
  polls.delete(messageId)
  return true
}
// ----------------------------- COMMANDS -------------------------------------
async function onMessage(ev) {
  const cmd = ev.command
  if (!cmd || !ev.threadId) return
  const command = String(cmd.name || '').toLowerCase()
  const commandText = String(cmd.text || '').trim()
  const threadId = ev.threadId
  const replyTo = ev.message?.messageId

  try {
    switch (command) {
      case 'help':
        await send(threadId, HELP_TEXT, { replyTo })
        break
      case 'ping':
        await send(threadId, TEXT.pong, { buttons: [{ id: 'again', label: TEXT.again }], replyTo })
        break
      case 'dice':
        await send(threadId, `🎲 ${1 + Math.floor(Math.random() * 6)}`, { replyTo })
        break
      case 'coin':
        await send(threadId, `🪙 ${Math.random() < 0.5 ? 'Heads' : 'Tails'}`, { replyTo })
        break
      case 'ai': {
        if (!commandText) { await send(threadId, TEXT.aiNeedQuestion, { replyTo }); break }
        if (!openai) { await send(threadId, TEXT.aiUnavailable, { replyTo }); break }
        const userId = getUserId(ev)
        const last = aiCooldowns.get(userId) || 0
        if (Date.now() - last < AI_COOLDOWN_MS) { await send(threadId, 'Please wait a few seconds before asking Noor again.', { replyTo }); break }
        aiCooldowns.set(userId, Date.now())
        await send(threadId, TEXT.aiThinking, { replyTo })
        try { await send(threadId, await askNoorAI(threadId, userId, commandText)) }
        catch (error) { console.warn('AI failed:', error.message); await send(threadId, TEXT.aiError) }
        break
      }
      case 'resetai': {
        const userId = getUserId(ev)
        aiMemory.delete(`${threadId}:${userId}`)
        await send(threadId, TEXT.aiReset, { replyTo })
        break
      }
      case 'poll': {
        if (!commandText) { await send(threadId, TEXT.needQ, { replyTo }); break }
        const result = await send(threadId, TEXT.poll(commandText.slice(0, 200)), {
          buttons: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], replyTo
        })
        const messageId = result.message?.messageId || result.messageId || result.id
        if (messageId) polls.set(String(messageId), { question: commandText.slice(0, 200), votes: new Map(), closed: false, threadId })
        break
      }
      case 'close': {
        if (!isStaff(ev)) { await send(threadId, 'Only community staff can close polls.', { replyTo }); break }
        const messageId = ev.message?.replyMessageId
        if (!messageId || !await closePoll(threadId, String(messageId))) await send(threadId, 'Reply to an active poll with !close.', { replyTo })
        break
      }
      case 'rooms': {
        const result = await api('GET', '/live-rooms')
        const roomList = result.roomList ?? []
        if (!roomList.length) { await send(threadId, TEXT.noRooms, { replyTo }); break }
        const lines = roomList.slice(0, 20).map(room => `• ${room.title || 'Live room'} — ${room.participantCount ?? 0} participants`)
        await send(threadId, `${TEXT.rooms}:\n${lines.join('\n')}`, { replyTo })
        break
      }
      case 'join':
        try { await joinRoom(threadId); await send(threadId, TEXT.joined, { replyTo }) }
        catch (error) { await send(threadId, TEXT.joinFail(error.code || error.message), { replyTo }) }
        break
      case 'leave':
        if (!voiceRooms.has(threadId)) await send(threadId, TEXT.notInRoom, { replyTo })
        else { await leaveRoom(threadId); await send(threadId, TEXT.left, { replyTo }) }
        break
      case 'play': {
        if (!commandText) { await send(threadId, TEXT.needSong, { replyTo }); break }
        if (!voiceRooms.has(threadId)) { await send(threadId, TEXT.notInRoom, { replyTo }); break }
        await send(threadId, TEXT.searching(commandText), { replyTo })
        try {
          const track = await queueSong(threadId, commandText)
          const state = getMusicState(threadId)
          await send(threadId, state.current ? TEXT.queued(track.title) : TEXT.queued(track.title))
        } catch (error) { await send(threadId, error.message || TEXT.noMatch) }
        break
      }
      case 'skip': {
        const state = getMusicState(threadId)
        if (!state.current) { await send(threadId, 'Nothing is playing right now.', { replyTo }); break }
        state.skipRequested = true
        const entry = voiceRooms.get(threadId)
        entry?.audioAbort?.abort()
        entry?.ff?.kill('SIGKILL')
        await send(threadId, TEXT.skipped, { replyTo })
        break
      }
      case 'stop': {
        const state = getMusicState(threadId)
        state.queue = []
        state.randomMode = false
        state.stopRequested = true
        state.skipRequested = false
        const entry = voiceRooms.get(threadId)
        entry?.audioAbort?.abort()
        entry?.ff?.kill('SIGKILL')
        await send(threadId, TEXT.stopped, { replyTo })
        break
      }
      case 'queue': {
        const state = getMusicState(threadId)
        const lines = []
        if (state.current) lines.push(`Now: ${state.current.title}`)
        state.queue.slice(0, 15).forEach((track, i) => lines.push(`${i + 1}. ${track.title}`))
        await send(threadId, lines.length ? `${TEXT.queueTitle}\n${lines.join('\n')}` : TEXT.queueEmpty, { replyTo })
        break
      }
      case 'random': {
        const state = getMusicState(threadId)
        if (commandText.toLowerCase() === 'off') {
          state.randomMode = false
          await send(threadId, TEXT.randomOff, { replyTo })
        } else {
          if (!voiceRooms.has(threadId)) { await send(threadId, TEXT.notInRoom, { replyTo }); break }
          state.randomMode = true
          await send(threadId, TEXT.randomOn, { replyTo })
          if (!state.running) queueMicrotask(() => pumpMusic(threadId).catch(e => console.warn('Random queue failed:', e.message)))
        }
        break
      }
      default:
        break
    }
  } catch (error) {
    console.error(`Command ${command} failed:`, error.message, error.code || '')
    await send(threadId, `Command failed: ${error.message}`).catch(() => {})
  }
}

// ----------------------------- BUTTONS --------------------------------------
async function onInteraction(ev) {
  const threadId = ev.threadId
  const who = ev.user?.nickname || TEXT.someone
  if (ev.buttonId === 'again') {
    await send(threadId, `🏓 Pong again, ${who}!`)
    await editMessage(threadId, ev.messageId, { removeButtons: true }).catch(() => {})
    return
  }
  if (ev.buttonId !== 'yes' && ev.buttonId !== 'no') return
  const poll = polls.get(String(ev.messageId))
  if (!poll || poll.closed) return
  const voter = ev.user?.uid
  if (!voter) return
  poll.votes.set(voter, ev.buttonId)
  const { yes, no } = pollCounts(poll)
  const content = `📊 **Poll:** ${poll.question}\n👍 Yes: ${yes}\n👎 No: ${no}`
  await editMessage(threadId, ev.messageId, { content }).catch(error => console.warn('Poll update failed:', error.message))
}
// ----------------------------- EVENTS ---------------------------------------
async function handleEvent(ev) {
  if (!ev?.type) return
  try {
    switch (ev.type) {
      case 'message': await onMessage(ev); break
      case 'interaction': await onInteraction(ev); break
      case 'thread.added': {
        const title = ev.thread?.title || 'Pakistan Community'
        await send(ev.threadId, `🇵🇰 Welcome to ${title}!\nI'm Noor, your community bot. Pakistan has a rich history, from the ancient Indus Valley Civilization to the creation of Pakistan in 1947. Type !help to see what I can do.`)
        break
      }
      case 'room.ready': await publishAudio(ev.threadId); break
      case 'room.kicked':
      case 'room.end': await leaveRoom(ev.threadId, false); break
      case 'room.join':
      case 'room.leave': console.log(ev.type, ev.threadId, ev.user?.nickname || 'unknown'); break
      default: break
    }
  } catch (error) {
    console.warn(`Event ${ev.type} failed:`, error.message)
  }
}

// ----------------------------- POLLING --------------------------------------
async function start() {
  const me = await api('GET', '/me')
  console.log(`Connected as ${me.name || me.nickname || 'Noor'} (${me.kind || 'bot'}, ${me.eventsMode || 'polling'})`)
  if (me.eventsMode && me.eventsMode !== 'polling') {
    throw new Error(`Bot is configured for ${me.eventsMode}; set it to polling and leave webhook URL empty.`)
  }
  await api('PATCH', '/me', { statusText: 'Type !help | AI & music' }).catch(error => console.warn('Could not update bot status:', error.message))

  try {
    const { readFile } = await import('node:fs/promises')
    cursor = (await readFile(CURSOR_FILE, 'utf8')).trim()
  } catch { cursor = '' }

  console.log('Noor polling started.')
  while (true) {
    try {
      const path = `/events?wait=25${cursor ? `&after=${encodeURIComponent(cursor)}` : ''}`
      const page = await api('GET', path)
      if (page.missed) console.warn('Some events were missed; continuing from the latest cursor.')
      for (const ev of page.eventList || []) await handleEvent(ev)
      if (page.cursor) {
        cursor = page.cursor
        const { writeFile } = await import('node:fs/promises')
        await writeFile(CURSOR_FILE, cursor, 'utf8').catch(() => {})
      }
    } catch (error) {
      if (error.code === 'invalid_cursor') {
        cursor = ''
        const { writeFile } = await import('node:fs/promises')
        await writeFile(CURSOR_FILE, '', 'utf8').catch(() => {})
        console.warn('Polling cursor expired; restarting from latest events.')
      } else if (error.status === 401 || error.status === 403) {
        console.error('Bot authentication/permission error:', error.message, error.code)
        await sleep(10000)
      } else {
        console.warn('Polling error:', error.message, error.code || '')
        await sleep(2500)
      }
    }
  }
}

start().catch(error => {
  console.error('Noor startup failed:', error.message, error.code || '')
  process.exitCode = 1
})
