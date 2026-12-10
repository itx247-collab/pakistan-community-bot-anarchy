
/*
 * NOOR — Pakistan Community Bot
 * Anarchy polling + OpenAI + LiveKit + online music
 * Node.js 22+
 *
 * Required environment:
 * BOT_TOKEN
 * OPENAI_API_KEY
 *
 * Optional:
 * OPENAI_MODEL
 * AUDIUS_API_KEY
 * JAMENDO_CLIENT_ID
 * BOT_LANG
 */

import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { Readable } from 'node:stream'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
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
const CURSOR_FILE = 'cursor.txt'

const STAFF_ROLES = new Set([100, 101, 102])
const SAMPLE_RATE = 48000
const CHANNELS = 1
const FRAME_SAMPLES = 480
const MAX_AI_TURNS = 10

if (!TOKEN) throw new Error('BOT_TOKEN is missing.')

const openai = OPENAI_API_KEY
  ? new OpenAI({ apiKey: OPENAI_API_KEY })
  : null

const TEXT = {
  help: `🇵🇰 **Noor — Pakistan Community Bot**

**Community**
!help — Show commands
!ping — Check response
!dice — Roll a dice
!coin — Flip a coin

**AI**
!ai question — Ask AI
!resetai — Clear your AI conversation

**Polls**
!poll question — Create a poll
!close — Close your poll (staff)

**Voice**
!rooms — Show live rooms
!join — Join this chat's voice room
!leave — Leave voice room

**Music**
!play song — Search and play music
!random — Continuous random music
!random off — Stop random mode
!skip — Skip current song
!stop — Stop playback
!queue — Show music queue

No points, scores, or leaderboards.`
}

const polls = new Map()
const aiMemory = new Map()
const musicStates = new Map()
const voiceRooms = new Map()
let livekit = null

// ----------------------------- SMALL HELPERS -------------------------------

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

function normalizeTitle(value) {
  return cleanText(value)
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function titleScore(query, title) {
  const q = normalizeTitle(query)
  const t = normalizeTitle(title)
  if (!q || !t) return 0
  if (q === t) return 1
  if (t.includes(q) || q.includes(t)) return 0.85

  const qa = new Set(q.split(' ').filter(Boolean))
  const ta = new Set(t.split(' ').filter(Boolean))
  const overlap = [...qa].filter(word => ta.has(word)).length

  if (!overlap) return 0
  const precision = overlap / qa.size
  const recall = overlap / ta.size
  const f1 = (2 * precision * recall) / (precision + recall)

  return Math.min(0.95, f1)
}

function getUserId(ev) {
  return ev.message?.author?.uid ||
    ev.user?.uid ||
    'unknown'
}

function getUserName(ev) {
  return cleanText(
    ev.message?.author?.nickname ||
    ev.user?.nickname ||
    'friend'
  )
}

function isStaff(ev) {
  return STAFF_ROLES.has(Number(ev.message?.author?.role))
}

function getMusicState(threadId) {
  if (!musicStates.has(threadId)) {
    musicStates.set(threadId, {
      queue: [],
      randomMode: false,
      running: false,
      current: null,
      stopRequested: false
    })
  }
  return musicStates.get(threadId)
}

// ----------------------------- ANARCHY API ----------------------------------

async function api(method, path, body = undefined, extraHeaders = {}) {
  const headers = {
    Authorization: `Bot ${TOKEN}`,
    ...extraHeaders
  }

  if (body !== undefined) headers['Content-Type'] = 'application/json'

  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(35000)
  })

  const raw = await response.text()
  let data = {}

  try {
    data = raw ? JSON.parse(raw) : {}
  } catch {
    throw new Error(`Anarchy returned invalid JSON (${response.status}).`)
  }

  if (!response.ok) {
    const message =
      data['anarchy:message'] ||
      data.message ||
      `Anarchy API error ${response.status}`

    const cause = data['anarchy:error'] || 'api_error'
    const error = new Error(`${cause}: ${message}`)
    error.status = response.status
    error.code = cause
    error.retryAfter = Number(response.headers.get('Retry-After')) || 0
    throw error
  }

  return data
}

async function send(threadId, content, buttons = undefined) {
  const body = { content: String(content).slice(0, 2000) }
  if (buttons?.length) body.buttons = buttons.slice(0, 5)

  return api(
    'POST',
    `/threads/${encodeURIComponent(threadId)}/messages`,
    body
  )
}

async function editMessage(threadId, messageId, body) {
  return api(
    'PATCH',
    `/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}`,
    body
  )
}

// ----------------------------- AI ------------------------------------------

async function answerAI(userId, question) {
  if (!openai) {
    return 'AI is not configured. Please add OPENAI_API_KEY in Render.'
  }

  const q = cleanText(question).slice(0, 3000)
  if (!q) return 'Write a question after !ai.'

  const history = aiMemory.get(userId) || []

  const input = [
    ...history,
    { role: 'user', content: q }
  ]

  const response = await openai.responses.create({
    model: OPENAI_MODEL,
    instructions:
      'You are Noor, a friendly assistant for Pakistan Community. ' +
      'Default to English. If the user writes in Urdu or Roman Urdu, ' +
      'reply in the same language. Be helpful, accurate and concise. ' +
      'Never claim to have performed actions you cannot perform. ' +
      'Do not create points, scores, ranks or leaderboards.',
    input,
    max_output_tokens: 500
  })

  const answer = cleanText(response.output_text) ||
    'I could not prepare an answer. Please try again.'

  const updated = [
    ...input,
    { role: 'assistant', content: answer }
  ]

  aiMemory.set(userId, updated.slice(-MAX_AI_TURNS * 2))
  return answer.slice(0, 1900)
}

// ----------------------------- MUSIC PROVIDERS -----------------------------

async function providerJson(url, headers = {}) {
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(18000),
    redirect: 'follow'
  })

  if (!response.ok) {
    throw new Error(`Music provider HTTP ${response.status}`)
  }

  return response.json()
}

function audiusHeaders() {
  return AUDIUS_API_KEY
    ? { 'x-api-key': AUDIUS_API_KEY }
    : {}
}

function makeTrack(title, url, duration, score, source, headers = {}) {
  if (!title || !url) return null

  return {
    title: cleanText(title),
    url,
    duration: Number(duration) || 0,
    score,
    source,
    headers
  }
}

async function searchAudius(query) {
  const url = new URL('https://api.audius.co/v1/tracks/search')
  url.searchParams.set('query', query)
  url.searchParams.set('limit', '20')
  url.searchParams.set('app_name', 'NoorCommunityBot')

  const result = await providerJson(url, audiusHeaders())

  return (result.data || [])
    .filter(track => track.id && track.title && track.is_streamable !== false)
    .map(track => {
      const title = `${track.title} ${track.user?.name || ''}`
      const score = titleScore(query, title)

      return makeTrack(
        `${track.title}${track.user?.name ? ` — ${track.user.name}` : ''}`,
        `https://api.audius.co/v1/tracks/${encodeURIComponent(track.id)}/stream?app_name=NoorCommunityBot`,
        track.duration,
        score,
        'Audius',
        audiusHeaders()
      )
    })
    .filter(Boolean)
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

  return (result.results || [])
    .filter(track => track.id && track.audio && track.name)
    .map(track => {
      const title = `${track.name} ${track.artist_name || ''}`

      return makeTrack(
        `${track.name}${track.artist_name ? ` — ${track.artist_name}` : ''}`,
        track.audio,
        track.duration,
        titleScore(query, title),
        'Jamendo'
      )
    })
    .filter(Boolean)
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

  const checked = await Promise.allSettled(
    docs.map(async doc => {
      if (!doc.identifier) return null

      const metadata = await providerJson(
        `https://archive.org/metadata/${encodeURIComponent(doc.identifier)}`
      )

      const license = String(
        metadata.metadata?.licenseurl || ''
      ).toLowerCase()

      if (
        !license.includes('creativecommons.org') &&
        !license.includes('publicdomain')
      ) return null

      const audio = (metadata.files || []).find(file =>
        /\.(mp3|ogg|flac|m4a|wav)$/i.test(file.name || '') &&
        file.source !== 'metadata' &&
        Number(file.size || 0) > 0
      )

      if (!audio) return null

      const title = metadata.metadata?.title || doc.title || doc.identifier

      return makeTrack(
        title,
        `https://archive.org/download/${encodeURIComponent(doc.identifier)}/${encodeURIComponent(audio.name)}`,
        0,
        titleScore(query, title),
        'Internet Archive'
      )
    })
  )

  return checked
    .filter(item => item.status === 'fulfilled' && item.value)
    .map(item => item.value)
}

async function searchOnlineTrack(query) {
  const q = cleanText(query).slice(0, 180)
  if (!q) return null

  const providers = [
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

  if (!best || best.score < 0.38) {
    console.log('No close music match:', q)
    return null
  }

  console.log(
    `Selected ${best.source}: ${best.title} (${best.score.toFixed(2)})`
  )

  return best
}

async function findRandomTrack() {
  const topics = [
    'Pakistani music',
    'Punjabi music',
    'Urdu music',
    'Bollywood music',
    'Coke Studio',
    'international pop',
    'qawwali',
    'soft relaxing music',
    'instrumental music'
  ]

  const topic = topics[Math.floor(Math.random() * topics.length)]
  return searchOnlineTrack(topic)
}
// ----------------------------- LIVEKIT --------------------------------------

async function joinRoom(threadId) {
  if (voiceRooms.has(threadId)) return

  livekit ||= await import('@livekit/rtc-node')

  const permit = await api(
    'POST',
    `/live-rooms/${encodeURIComponent(threadId)}/join`
  )

  if (!permit.url || !permit.token) {
    throw new Error('LiveKit did not return a room URL and token.')
  }

  const room = new livekit.Room()

  const entry = {
    room,
    connecting: null,
    source: null,
    track: null,
    ready: false,
    audioAbort: null,
    ff: null
  }

  voiceRooms.set(threadId, entry)

  entry.connecting = room.connect(
    permit.url,
    permit.token,
    { autoSubscribe: false, dynacast: false }
  )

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
  entry.track = livekit.LocalAudioTrack.createAudioTrack(
    'music',
    entry.source
  )

  await entry.room.localParticipant.publishTrack(
    entry.track,
    new livekit.TrackPublishOptions({
      source: livekit.TrackSource.SOURCE_MICROPHONE
    })
  )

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

  if (notifyServer) {
    await api(
      'POST',
      `/live-rooms/${encodeURIComponent(threadId)}/leave`
    ).catch(error => {
      console.warn('LiveKit leave notice failed:', error.message)
    })
  }
}

// ----------------------------- PLAY AUDIO ----------------------------------

function playStream(entry, track, state) {
  return new Promise((resolve, reject) => {
    if (!entry.ready || !entry.source) {
      reject(new Error('LiveKit audio source is not ready.'))
      return
    }

    const controller = new AbortController()
    entry.audioAbort = controller

    let ff = null
    let audioStream = null
    let settled = false
    let buffer = Buffer.alloc(0)
    let stderr = ''

    const finish = error => {
      if (settled) return
      settled = true

      controller.abort()
      audioStream?.destroy()

      if (entry.audioAbort === controller) {
        entry.audioAbort = null
      }

      if (entry.ff === ff) {
        entry.ff = null
      }

      ff?.kill('SIGKILL')

      if (error) reject(error)
      else resolve()
    }

    async function start() {
      try {
        const response = await fetch(track.url, {
          headers: track.headers || {},
          signal: controller.signal,
          redirect: 'follow'
        })

        if (!response.ok || !response.body) {
          throw new Error(`Audio source HTTP ${response.status}`)
        }

        if (state.stopRequested) {
          finish()
          return
        }

        ff = spawn('ffmpeg', [
          '-hide_banner',
          '-loglevel', 'error',
          '-i', 'pipe:0',
          '-f', 's16le',
          '-ar', String(SAMPLE_RATE),
          '-ac', String(CHANNELS),
          'pipe:1'
        ], {
          stdio: ['pipe', 'pipe', 'pipe']
        })

        entry.ff = ff

        ff.stderr.on('data', chunk => {
          stderr += chunk.toString()
          if (stderr.length > 4000) stderr = stderr.slice(-4000)
        })

        audioStream = Readable.fromWeb(response.body)

        audioStream.on('error', error => {
          if (!state.stopRequested) finish(error)
        })

        audioStream.pipe(ff.stdin)

        ff.stdin.on('error', error => {
          if (!state.stopRequested) finish(error)
        })

        ff.stdout.on('data', async chunk => {
          if (settled) return

          ff.stdout.pause()

          try {
            buffer = Buffer.concat([buffer, chunk])

            while (
              buffer.length >= FRAME_SAMPLES * 2 &&
              !state.stopRequested &&
              !settled
            ) {
              const pcm = new Int16Array(FRAME_SAMPLES)

              for (let i = 0; i < FRAME_SAMPLES; i++) {
                pcm[i] = buffer.readInt16LE(i * 2)
              }

              buffer = buffer.subarray(FRAME_SAMPLES * 2)

              await entry.source.captureFrame(
                new livekit.AudioFrame(
                  pcm,
                  SAMPLE_RATE,
                  CHANNELS,
                  FRAME_SAMPLES
                )
              )
            }
          } catch (error) {
            finish(error)
          } finally {
            if (!settled) ff.stdout.resume()
          }
        })

        ff.on('error', finish)

        ff.on('close', async code => {
          if (settled) return

          if (state.stopRequested) {
            finish()
            return
          }

          if (code !== 0) {
            finish(
              new Error(stderr.slice(-1000) || `FFmpeg exited ${code}`)
            )
            return
          }

          try {
            await entry.source.waitForPlayout()
            finish()
          } catch (error) {
            finish(error)
          }
        })

        if (state.stopRequested) finish()
      } catch (error) {
        if (
          state.stopRequested ||
          error.name === 'AbortError'
        ) {
          finish()
        } else {
          finish(error)
        }
      }
    }

    start()
  })
}

// ----------------------------- MUSIC QUEUE ---------------------------------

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

          if (track) {
            await send(
              threadId,
              `🔀 Random pick: ${track.title} (${track.source})`
            )
          }
        } catch (error) {
          console.warn('Random search failed:', error.message)
          await sleep(5000)
        }

        if (!track && state.randomMode) {
          await sleep(5000)
          continue
        }
      }

      if (!track) break

      state.current = track
      state.stopRequested = false

      await send(
        threadId,
        `▶️ Now playing: ${track.title}\nSource: ${track.source}`
      )

      try {
        await playStream(entry, track, state)
      } catch (error) {
        if (!state.stopRequested) {
          console.warn('Playback failed:', error.message)
          await send(
            threadId,
            'Could not play that audio. Moving to the next track.'
          )
        }
      }

      state.current = null

      if (state.stopRequested) break
    }
  } finally {
    state.running = false
    state.current = null

    if (
      (state.queue.length || state.randomMode) &&
      voiceRooms.get(threadId)?.ready &&
      !state.stopRequested
    ) {
      queueMicrotask(() => {
        pumpMusic(threadId).catch(error => {
          console.warn('Music queue error:', error.message)
        })
      })
    }
  }
}

async function queueSong(threadId, query) {
  const room = voiceRooms.get(threadId)

  if (!room) throw new Error('Noor is not in the voice room. Use !join first.')
  if (!room.ready) throw new Error('Noor is connecting to voice. Try again shortly.')

  const track = await searchOnlineTrack(query)
  if (!track) {
    throw new Error(
      'No close match was found in Audius, Jamendo or Internet Archive.'
    )
  }

  const state = getMusicState(threadId)
  state.queue.push(track)

  if (!state.running) {
    queueMicrotask(() => {
      pumpMusic(threadId).catch(error => {
        console.warn('Queue start failed:', error.message)
      })
    })
  }

  return track
}
// ----------------------------- COMMAND HANDLER -----------------------------

async function onMessage(ev) {
  const threadId = String(ev.threadId || '')
  const message = ev.message || {}
  const userId = getUserId(ev)
  const username = getUserName(ev)

  // Prefer Anarchy's parsed command fields.
  const commandName = ev.command?.name
  const commandText = ev.command?.text ??
    (message.content || '').replace(/^!\S+\s*/, '')

  const rawContent = String(message.content || '')
  const parsedName = rawContent.match(/^!([a-zA-Z]+)/)?.[1]
  const command = String(commandName || parsedName || '').toLowerCase()
  const args = cleanText(
    ev.command?.text ??
    rawContent.replace(/^!\S+\s*/, '')
  )

  if (!command) return

  try {
    switch (command) {
      case 'help':
        await send(threadId, TEXT.help)
        break

      case 'ping':
        await send(
          threadId,
          `🏓 Pong, ${username}! Noor is online.`,
          [{ id: 'again', label: 'Again' }]
        )
        break

      case 'dice': {
        const roll = Math.floor(Math.random() * 6) + 1
        await send(threadId, `🎲 ${username} rolled a ${roll}.`)
        break
      }

      case 'coin': {
        const result = Math.random() < 0.5 ? 'Heads' : 'Tails'
        await send(threadId, `🪙 ${result}!`)
        break
      }

      case 'ai': {
        if (!args) {
          await send(threadId, 'Ask me something: `!ai your question`')
          break
        }

        await send(threadId, '🤖 Thinking...')
        const answer = await answerAI(userId, args)
        await send(threadId, answer)
        break
      }

      case 'resetai':
        aiMemory.delete(userId)
        await send(threadId, '🧹 Your AI conversation has been reset.')
        break

      case 'poll': {
        if (!args) {
          await send(threadId, 'Usage: `!poll Should we organize an event?`')
          break
        }

        const pollMessage = await send(
          threadId,
          `📊 **Poll by ${username}**\n${args}\n\nChoose your answer:`,
          [
            { id: 'poll_yes', label: 'Yes' },
            { id: 'poll_no', label: 'No' }
          ]
        )

        const messageId =
          pollMessage.message?.messageId ||
          pollMessage.messageId

        if (messageId) {
          polls.set(`${threadId}:${messageId}`, {
            question: args,
            creator: userId,
            yes: new Set(),
            no: new Set(),
            closed: false
          })
        }
        break
      }

      case 'close': {
        if (!isStaff(ev)) {
          await send(threadId, 'Only community staff can close polls.')
          break
        }

        const active = [...polls.entries()].filter(([key, poll]) =>
          key.startsWith(`${threadId}:`) && !poll.closed
        )

        if (!active.length) {
          await send(threadId, 'There are no open polls in this chat.')
          break
        }

        const [key, poll] = active[active.length - 1]
        poll.closed = true
        polls.set(key, poll)

        const [pollThread, messageId] = key.split(':')

        await editMessage(pollThread, messageId, {
          removeButtons: true
        }).catch(error => {
          console.warn('Poll button cleanup failed:', error.message)
        })

        await send(
          threadId,
          `📊 Poll closed.\nYes: ${poll.yes.size}\nNo: ${poll.no.size}`
        )
        break
      }

      case 'rooms': {
        const result = await api('GET', '/live-rooms')
        const rooms = result.roomList || []

        if (!rooms.length) {
          await send(threadId, 'There are no active community live rooms.')
          break
        }

        const lines = rooms.map(room =>
          `• ${room.title || 'Live room'} — ${room.threadId}` +
          `${room.joined ? ' (Noor joined)' : ''}`
        )

        await send(threadId, `🎙️ **Community live rooms**\n${lines.join('\n')}`)
        break
      }

      case 'join': {
        await joinRoom(threadId)
        await send(threadId, '🎙️ Noor is joining the voice room. Please wait for audio readiness.')
        break
      }

      case 'leave': {
        const state = getMusicState(threadId)
        state.stopRequested = true
        state.randomMode = false
        state.queue = []

        const entry = voiceRooms.get(threadId)
        if (entry) {
          stopCurrentAudio(entry)
          await leaveRoom(threadId)
        }

        await send(threadId, '👋 Noor left the voice room.')
        break
      }

      case 'play': {
        if (!args) {
          await send(threadId, 'Usage: `!play song name`')
          break
        }

        const room = voiceRooms.get(threadId)
        if (!room) {
          await send(threadId, 'Use `!join` first so Noor can enter the voice room.')
          break
        }

        await send(threadId, `🔎 Searching for: ${args}`)

        const track = await queueSong(threadId, args)

        const state = getMusicState(threadId)
        const position = state.queue.findIndex(item => item === track) + 1

        await send(
          threadId,
          `➕ Added: ${track.title}\nSource: ${track.source}` +
          (position > 0 ? `\nQueue position: ${position}` : '')
        )
        break
      }

      case 'random': {
        const state = getMusicState(threadId)

        if (args.toLowerCase() === 'off') {
          state.randomMode = false
          await send(threadId, '🔀 Random music mode is off.')
          break
        }

        if (!voiceRooms.get(threadId)?.ready) {
          await send(threadId, 'Use `!join` first and wait for Noor to connect.')
          break
        }

        state.randomMode = true
        state.stopRequested = false

        await send(threadId, '🔀 Random music mode is on. I will keep finding tracks.')

        if (!state.running) {
          queueMicrotask(() => pumpMusic(threadId).catch(error => {
            console.warn('Random music error:', error.message)
          }))
        }
        break
      }

      case 'skip': {
        const state = getMusicState(threadId)

        if (!state.current) {
          await send(threadId, 'There is no song playing right now.')
          break
        }

        state.stopRequested = true
        const entry = voiceRooms.get(threadId)
        entry?.audioAbort?.abort()
        entry?.ff?.kill('SIGKILL')

        await send(threadId, '⏭️ Skipping the current song.')
        break
      }

      case 'stop': {
        const state = getMusicState(threadId)

        state.stopRequested = true
        state.randomMode = false
        state.queue = []

        const entry = voiceRooms.get(threadId)
        if (entry) stopCurrentAudio(entry)

        await send(threadId, '⏹️ Music stopped and the queue cleared.')
        break
      }

      case 'queue': {
        const state = getMusicState(threadId)
        const lines = []

        if (state.current) {
          lines.push(`▶️ Now: ${state.current.title}`)
        }

        state.queue.slice(0, 15).forEach((track, index) => {
          lines.push(`${index + 1}. ${track.title} (${track.source})`)
        })

        if (state.randomMode) lines.push('🔀 Random mode: ON')

        await send(
          threadId,
          lines.length
            ? `🎵 **Music queue**\n${lines.join('\n')}`
            : 'The music queue is empty.'
        )
        break
      }

      default:
        // Ignore commands Noor does not recognize.
        break
    }
  } catch (error) {
    console.error(`Command !${command} failed:`, error)
    await send(
      threadId,
      `⚠️ ${error.message || 'Something went wrong.'}`
    ).catch(() => {})
  }
}

// ----------------------------- BUTTON INTERACTIONS -------------------------

async function onInteraction(ev) {
  const threadId = String(ev.threadId || '')
  const who = cleanText(ev.user?.nickname || 'friend')

  if (ev.buttonId === 'again') {
    await send(threadId, `🏓 Pong again, ${who}!`)
    await editMessage(threadId, ev.messageId, {
      removeButtons: true
    }).catch(() => {})
    return
  }

  if (ev.buttonId === 'poll_yes' || ev.buttonId === 'poll_no') {
    const key = `${threadId}:${ev.messageId}`
    const poll = polls.get(key)

    if (!poll || poll.closed) {
      await send(threadId, 'This poll is closed or no longer available.')
      return
    }

    const userId = ev.user?.uid || 'unknown'

    poll.yes.delete(userId)
    poll.no.delete(userId)

    if (ev.buttonId === 'poll_yes') {
      poll.yes.add(userId)
    } else {
      poll.no.add(userId)
    }

    polls.set(key, poll)

    await send(
      threadId,
      `Vote recorded for ${who}. Yes: ${poll.yes.size} · No: ${poll.no.size}`
    )
  }
}

// ----------------------------- ANARCHY EVENTS ------------------------------

async function handleEvent(ev) {
  if (!ev || !ev.type) return

  try {
    switch (ev.type) {
      case 'message':
        await onMessage(ev)
        break

      case 'interaction':
        await onInteraction(ev)
        break

      case 'thread.added':
        await send(
          ev.threadId,
          '🇵🇰 **Assalam-o-Alaikum! Welcome to Pakistan Community!**\n\n' +
          'Pakistan was founded on 14 August 1947. From the Indus Valley ' +
          'Civilization to our independence, our land has a rich history, ' +
          'culture and heritage.\n\n' +
          'I am Noor, your community bot. Type `!help` to see my commands.'
        )
        break

      case 'room.ready':
        await publishAudio(String(ev.threadId))
        break

      case 'room.kicked':
      case 'room.end':
        await leaveRoom(String(ev.threadId), false)
        break

      case 'thread.removed':
        await leaveRoom(String(ev.threadId), false)
        break

      default:
        // Ignore event types this bot does not need.
        break
    }
  } catch (error) {
    console.error(`Event ${ev.type} failed:`, error.message)
  }
}
// ----------------------------- HEALTH SERVER -------------------------------

createServer((req, res) => {
  if (req.url === '/' || req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      bot: 'Noor',
      status: 'online'
    }))
    return
  }

  res.writeHead(404)
  res.end('Not found')
}).listen(PORT, '0.0.0.0', () => {
  console.log(`Noor health server listening on ${PORT}`)
})

// ----------------------------- POLLING --------------------------------------

function readCursor() {
  if (!existsSync(CURSOR_FILE)) return '0'

  try {
    return cleanText(readFileSync(CURSOR_FILE, 'utf8')) || '0'
  } catch {
    return '0'
  }
}

function saveCursor(cursor) {
  writeFileSync(CURSOR_FILE, String(cursor), 'utf8')
}

async function pollingLoop() {
  let cursor = readCursor()

  console.log('Noor polling started.')

  while (true) {
    try {
      const params = new URLSearchParams({
        wait: '25',
        after: cursor,
        limit: '50'
      })

      const result = await api(
        'GET',
        `/events?${params.toString()}`
      )

      const events = result.eventList || []

      if (result.missed) {
        console.warn('Anarchy reports missed events. Continuing from new cursor.')
      }

      for (const ev of events) {
        await handleEvent(ev)
      }

      if (result.cursor !== undefined && result.cursor !== null) {
        cursor = String(result.cursor)
        saveCursor(cursor)
      }

      // Avoid hammering the API if a long poll returns immediately.
      if (!events.length) await sleep(1000)
    } catch (error) {
      console.error('Polling error:', error.message)

      if (error.code === 'invalid_cursor') {
        cursor = '0'
        saveCursor(cursor)
        console.warn('Polling cursor reset.')
      } else if (error.status === 401) {
        console.error('BOT_TOKEN is invalid or has been rotated. Stopping polling.')
        process.exit(1)
      } else {
        await sleep(
          error.retryAfter > 0
            ? error.retryAfter * 1000
            : 5000
        )
      }
    }
  }
}

// ----------------------------- STARTUP --------------------------------------

async function startBot() {
  console.log('Starting Noor...')

  const me = await api('GET', '/me')
  const bot = me.bot || {}

  console.log(
    `Connected as ${bot.name || 'Noor'} (${bot.kind || 'unknown'}, ${bot.eventsMode || 'unknown'})`
  )

  if (bot.eventsMode && bot.eventsMode !== 'polling') {
    throw new Error(
      'Noor is not configured for polling. Remove the webhook URL in Anarchy.'
    )
  }

  console.log(`Currently in ${me.threadList?.length || 0} chats.`)

  // Anarchy allows status text up to 40 characters.
  await api('PATCH', '/me', {
    statusText: 'Type !help | AI and music'
  }).catch(error => {
    console.warn('Could not update bot status:', error.message)
  })

  await pollingLoop()
}

startBot().catch(error => {
  console.error('Noor failed to start:', error)
  process.exit(1)
})
