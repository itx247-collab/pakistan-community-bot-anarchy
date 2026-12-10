
import express from 'express'
import OpenAI from 'openai'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'

const TOKEN = process.env.BOT_TOKEN
const OPENAI_API_KEY = process.env.OPENAI_API_KEY
const BOT_LANG = process.env.BOT_LANG || 'en'
const AI_MODEL = process.env.OPENAI_MODEL || 'gpt-4.1-mini'

const BASE = 'https://api.anarchyapps.org/bot-api/v1'
const PREFIX = '!'

if (!TOKEN) throw new Error('BOT_TOKEN is missing')

const openai = OPENAI_API_KEY
  ? new OpenAI({ apiKey: OPENAI_API_KEY })
  : null

const app = express()

app.get('/', (req, res) => {
  res.send('Pakistan Community Bot is online')
})

app.get('/health', (req, res) => {
  res.json({ status: 'online' })
})

app.listen(process.env.PORT || 10000, () => {
  console.log('Health server started')
})

const rooms = new Map()
const polls = new Map()
const aiMemory = new Map()

const STAFF_IDS = [100, 101, 102]

const T = {
  someone: 'Someone',
  notInRoom: 'Bot is not connected to a voice room.',
  notReady: 'Voice room is not ready yet.',
  streamFail: 'Could not play this song. Trying the next one.',
  playing: title => `🎵 Now playing: ${title}`,
  help: `🤖 Bot Commands

!help - Show commands
!ping - Check bot
!dice - Roll dice
!coin - Flip coin
!ai question - Ask AI
!resetai - Reset AI memory
!poll question - Create poll
!close - Close poll
!rooms - Show available rooms
!join - Join voice room
!leave - Leave voice room
!play song - Search and play
!random - Continuous random music
!random off - Disable random mode
!skip - Skip current song
!stop - Stop music
!queue - Show music queue`
}

async function api(method, path, body) {
  const response = await fetch(BASE + path, {
    method,
    headers: {
      Authorization: `Bot ${TOKEN}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': crypto.randomUUID()
    },
    body: body === undefined
      ? undefined
      : JSON.stringify(body)
  })

  const text = await response.text()
  let data = {}

  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = { raw: text }
  }

  if (!response.ok) {
    throw new Error(`Anarchy API ${response.status}: ${text}`)
  }

  return data
}

async function send(threadId, content, options = {}) {
  return api(
    'POST',
    `/threads/${encodeURIComponent(threadId)}/messages`,
    {
      content,
      buttons: options.buttons,
      replyMessageId: options.replyTo
    }
  )
}

async function edit(threadId, messageId, body) {
  return api(
    'PATCH',
    `/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}`,
    body
  )
}

function isStaff(ev) {
  const roles = ev.user?.roles || []
  const uid = ev.user?.uid

  return STAFF_IDS.includes(uid) ||
    roles.some(role => STAFF_IDS.includes(role))
}

function getCommand(text) {
  if (!text || !text.startsWith(PREFIX)) return null

  const parts = text.slice(PREFIX.length).trim().split(/\s+/)

  return {
    command: (parts.shift() || '').toLowerCase(),
    args: parts.join(' ')
  }
}

async function askAI(threadId, userId, question) {
  if (!openai) {
    return 'AI is not configured. Add OPENAI_API_KEY in Render.'
  }

  const key = `${threadId}:${userId}`
  let history = aiMemory.get(key) || []

  history.push({
    role: 'user',
    content: question
  })

  history = history.slice(-10)

  try {
    const result = await openai.responses.create({
      model: AI_MODEL,
      instructions:
        'You are a friendly assistant in Pakistan Community. ' +
        'Answer quickly, clearly and naturally. ' +
        'Default to English. Reply in Urdu or Roman Urdu ' +
        'when the user asks. Avoid unnecessarily long answers.',
      input: history
    })

    const answer =
      result.output_text || 'Sorry, I could not answer that.'

    history.push({
      role: 'assistant',
      content: answer
    })

    aiMemory.set(key, history.slice(-10))
    return answer

  } catch (error) {
    console.error('OpenAI error:', error.message)
    return 'AI is temporarily unavailable. Please try again.'
  }
}

  // Keep memory small for faster responses
  history = history.slice(-10)

  try {
    const result = await openai.responses.create({
      model: 'gpt-6',
      instructions:
        'You are a friendly assistant in Pakistan Community. ' +
        'Answer quickly, clearly and naturally. ' +
        'Default to English. Reply in Urdu or Roman Urdu ' +
        'when the user asks. Avoid unnecessarily long answers.',
      input: history
    })

    const answer =
      result.output_text || 'Sorry, I could not answer that.'

    history.push({
      role: 'assistant',
      content: answer
    })

    aiMemory.set(key, history.slice(-10))

    return answer

  } catch (error) {
    console.error('OpenAI error:', error.message)
    return 'AI is temporarily unavailable. Please try again.'
  }
}


/* ==================================================
   CONFIG
================================================== */

const TOKEN = process.env.BOT_TOKEN
const OPENAI_KEY = process.env.OPENAI_API_KEY
const AI_MODEL = process.env.OPENAI_MODEL || 'gpt-4.1-mini'

const API = 'https://api.anarchyapps.org/bot-api/v1'

if (!TOKEN) throw new Error('BOT_TOKEN is missing')

const ai = OPENAI_KEY
  ? new OpenAI({ apiKey: OPENAI_KEY })
  : null

/* ==================================================
   HEALTH SERVER
================================================== */

const app = express()

app.get('/', (req, res) => {
  res.send('Pakistan Community Bot is online')
})

app.get('/health', (req, res) => {
  res.json({ status: 'online' })
})

app.listen(process.env.PORT || 10000, () => {
  console.log('Health server running')
})

/* ==================================================
   GLOBAL STATE
================================================== */

const rooms = new Map()
const polls = new Map()
const aiMemory = new Map()

let lk = null
let cursor = null

const STAFF_IDS = [100, 101, 102]

const RANDOM_SONGS = [
  'Atif Aslam Dil Diyan Gallan',
  'Arijit Singh Kesariya',
  'Alan Walker Faded',
  'Rahat Fateh Ali Khan Zaroori Tha',
  'AP Dhillon Excuses',
  'Sidhu Moose Wala 295',
  'Shubh Cheques',
  'Ali Zafar Jhoom',
  'Nusrat Fateh Ali Khan Tumhe Dillagi',
  'Karan Aujla Softly',
  'Arijit Singh Channa Mereya',
  'Jubin Nautiyal Lut Gaye',
  'The Weeknd Blinding Lights',
  'Ed Sheeran Perfect',
  'Imagine Dragons Believer',
  'Marshmello Alone',
  'Sajjad Ali Lagaya Dil',
  'Farhan Saeed Roiyaan',
  'Young Stunners Gumaan',
  'Coke Studio Pasoori'
]

/* ==================================================
   ANARCHY API
================================================== */

async function api(method, path, body) {
  const response = await fetch(API + path, {
    method,
    headers: {
      Authorization: `Bot ${TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: body === undefined
      ? undefined
      : JSON.stringify(body)
  })

  const text = await response.text()

  let data = {}

  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = { raw: text }
  }

  if (!response.ok || data['anarchy:statuscode'] !== 0) {
    throw new Error(
      data['anarchy:error'] ||
      data['anarchy:message'] ||
      `API error ${response.status}`
    )
  }

  return data
}

async function send(threadId, content, options = {}) {
  return api(
    'POST',
    `/threads/${encodeURIComponent(threadId)}/messages`,
    {
      content,
      replyTo: options.replyTo,
      buttons: options.buttons
    }
  )
}

async function edit(threadId, messageId, body) {
  return api(
    'PATCH',
    `/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}`,
    body
  )
}

/* ==================================================
   TEXT / COMMAND HELPERS
================================================== */

function getCommand(ev) {
  if (ev.command?.name) {
    return {
      command: ev.command.name.toLowerCase(),
      args: ev.command.text || ''
    }
  }

  const text = ev.message?.content || ''

  if (!text.startsWith('!')) return null

  const parts = text.slice(1).trim().split(/\s+/)

  return {
    command: (parts.shift() || '').toLowerCase(),
    args: parts.join(' ')
  }
}

function isStaff(ev) {
  const role = ev.message?.author?.role

  return STAFF_IDS.includes(role)
}

const HELP = `🤖 Pakistan Community Bot

General:
!help
!ping
!dice
!coin

AI:
!ai question
!resetai

Polls:
!poll question
!close

Music:
!join
!leave
!play song name
!random
!random off
!skip
!stop
!queue
!rooms`

/* ==================================================
   AI CHAT
================================================== */

async function askAI(threadId, userId, question) {
  if (!ai) {
    return 'AI is not configured. Add OPENAI_API_KEY in Render.'
  }

  const key = `${threadId}:${userId}`

  let history = aiMemory.get(key) || []

  history.push({
    role: 'user',
    content: question
  })

  history = history.slice(-10)

  try {
    const response = await ai.responses.create({
      model: AI_MODEL,
      instructions:
        'You are a friendly community assistant. ' +
        'Answer quickly and naturally. Default to English. ' +
        'Use Urdu or Roman Urdu when asked. ' +
        'Keep answers useful and concise.',
      input: history
    })

    const answer =
      response.output_text ||
      'Sorry, I could not answer that.'

    history.push({
      role: 'assistant',
      content: answer
    })

    aiMemory.set(key, history.slice(-10))

    return answer

  } catch (error) {
    console.error('AI error:', error.message)

    return 'AI is temporarily unavailable. Try again shortly.'
  }
}

/* ==================================================
   MUSIC SEARCH
================================================== */

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, '')
    .replace(/official|video|audio|lyrics|lyric|music/gi, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function similarity(query, title) {
  const q = normalize(query).split(' ').filter(Boolean)
  const t = normalize(title).split(' ').filter(Boolean)

  if (!q.length || !t.length) return 0

  const matched = q.filter(word => t.includes(word)).length

  return matched / q.length
}

function runYtDlp(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('yt-dlp', args, {
      stdio: ['ignore', 'pipe', 'pipe']
    })

    let stdout = ''
    let stderr = ''

    child.stdout.on('data', chunk => {
      stdout += chunk.toString()
    })

    child.stderr.on('data', chunk => {
      stderr += chunk.toString()
    })

    child.on('error', reject)

    child.on('close', code => {
      if (code === 0) {
        resolve(stdout.trim())
      } else {
        reject(new Error(stderr || `yt-dlp error ${code}`))
      }
    })
  })
}

async function resolveOnlineTrack(query) {
  console.log('Music search:', query)

  const sources = [
    `ytsearch5:${query}`,
    `scsearch5:${query}`
  ]

  const results = await Promise.allSettled(
    sources.map(source =>
      runYtDlp([
        '--dump-single-json',
        '--flat-playlist',
        '--no-warnings',
        source
      ])
    )
  )

  const candidates = []

  for (const result of results) {
    if (result.status !== 'fulfilled') continue

    try {
      const data = JSON.parse(result.value)
      const entries = data.entries || [data]

      for (const item of entries) {
        if (!item?.title) continue

        const url =
          item.webpage_url ||
          item.original_url ||
          item.url

        if (!url) continue

        candidates.push({
          title: item.title,
          url,
          score: similarity(query, item.title)
        })
      }
    } catch (error) {
      console.warn('Search parse failed:', error.message)
    }
  }

  candidates.sort((a, b) => b.score - a.score)

  for (const candidate of candidates) {
    if (candidate.score < 0.60) continue

    try {
      const stream = await runYtDlp([
        '-f', 'bestaudio/best',
        '-g',
        '--no-warnings',
        candidate.url
      ])

      const streamUrl = stream.split('\n')[0]

      if (!streamUrl) continue

      return {
        title: candidate.title,
        url: streamUrl,
        originalUrl: candidate.url
      }

    } catch (error) {
      console.warn('Track extraction failed:', error.message)
    }
  }

  throw new Error('No playable track found')
}

/* ==================================================
   LIVEKIT ROOM JOIN
================================================== */

async function joinRoom(threadId) {
  if (rooms.has(threadId)) {
    return rooms.get(threadId)
  }

  if (rooms.size >= 3) {
    throw new Error('Bot can join only 3 rooms at a time')
  }

  lk ??= await import('@livekit/rtc-node')

  const result = await api(
    'POST',
    `/live-rooms/${encodeURIComponent(threadId)}/join`
  )

  if (!result.url || !result.token) {
    throw new Error('LiveKit response missing URL or token')
  }

  const room = new lk.Room()

  const entry = {
    room,
    threadId,
    connecting: null,
    source: null,
    track: null,
    ready: false,
    ff: null,
    queue: [],
    current: null,
    starting: false,
    randomMode: false,
    randomFailures: 0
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

    console.log('LiveKit connected:', threadId)

    return entry

  } catch (error) {
    rooms.delete(threadId)
    throw error
  }
}

/* ==================================================
   PUBLISH AUDIO WHEN ANARCHY SAYS ROOM READY
================================================== */

async function publishAudio(entry) {
  if (entry.ready) return

  const source = new lk.AudioSource(48000, 2)

  const track = lk.LocalAudioTrack.createAudioTrack(
    'community-music',
    source
  )

  await entry.room.localParticipant.publishTrack(track)

  entry.source = source
  entry.track = track
  entry.ready = true

  console.log('Audio ready in room:', entry.threadId)

  if (entry.queue.length || entry.randomMode) {
    startNextTrack(entry.threadId, entry).catch(console.error)
  }
}

/* ==================================================
   FFmpeg PLAYBACK
================================================== */

async function playStream(entry, track) {
  if (!entry.ready || !entry.source) {
    throw new Error('Audio source not ready')
  }

  const ff = spawn('ffmpeg', [
    '-re',
    '-i', track.url,
    '-vn',
    '-f', 's16le',
    '-ar', '48000',
    '-ac', '2',
    'pipe:1'
  ], {
    stdio: ['ignore', 'pipe', 'pipe']
  })

  entry.ff = ff

  return new Promise((resolve, reject) => {
    let finished = false
    let buffer = Buffer.alloc(0)

    function finish(error) {
      if (finished) return

      finished = true

      if (entry.ff === ff) {
        entry.ff = null
      }

      error ? reject(error) : resolve()
    }

    ff.stdout.on('data', async chunk => {
      if (finished) return

      buffer = Buffer.concat([buffer, chunk])

      const frameBytes = 480 * 2 * 2

      while (buffer.length >= frameBytes) {
        const data = buffer.subarray(0, frameBytes)
        buffer = buffer.subarray(frameBytes)

        const samples = new Int16Array(
          data.buffer.slice(
            data.byteOffset,
            data.byteOffset + data.byteLength
          )
        )

        try {
          const frame = new lk.AudioFrame(
            samples,
            48000,
            2,
            480
          )

          await entry.source.captureFrame(frame)

        } catch (error) {
          ff.kill()
          finish(error)
          return
        }
      }
    })

    ff.stderr.on('data', chunk => {
      console.warn('FFmpeg:', chunk.toString())
    })

    ff.on('error', finish)

    ff.on('close', code => {
      if (code === 0 || !entry.ff) {
        finish()
      } else {
        finish(new Error(`FFmpeg exit ${code}`))
      }
    })
  })
}

/* ==================================================
   QUEUE AND RANDOM PLAYBACK
================================================== */

async function startNextTrack(threadId, entry) {
  if (entry.starting || entry.ff || !entry.ready) return

  entry.starting = true

  try {
    while (rooms.get(threadId) === entry) {
      if (!entry.queue.length && entry.randomMode) {
        if (entry.randomFailures >= 3) {
          entry.randomMode = false

          await send(
            threadId,
            'Random music stopped after repeated search failures.'
          ).catch(() => {})

          break
        }

        const query =
          RANDOM_SONGS[
            Math.floor(Math.random() * RANDOM_SONGS.length)
          ]

        try {
          const track = await resolveOnlineTrack(query)

          entry.queue.push(track)
          entry.randomFailures = 0

        } catch (error) {
          entry.randomFailures++

          console.warn('Random search failed:', error.message)

          await new Promise(resolve => setTimeout(resolve, 2000))

          continue
        }
      }

      if (!entry.queue.length) break

      const track = entry.queue.shift()

      entry.current = track
      entry.starting = false

      await send(
        threadId,
        `🎵 Now playing: ${track.title}`
      ).catch(() => {})

      try {
        await playStream(entry, track)
      } catch (error) {
        console.error('Playback error:', error.message)

        await send(
          threadId,
          'Playback failed. Trying next song.'
        ).catch(() => {})
      }

      entry.starting = true
      entry.current = null
    }

  } finally {
    entry.starting = false
    entry.current = null
  }
}

async function playSong(threadId, query) {
  const entry = rooms.get(threadId)

  if (!entry) {
    await send(threadId, 'Use !join first.')
    return
  }

  if (!entry.ready) {
    await send(threadId, 'Voice room is not ready yet.')
    return
  }

  await send(threadId, `🔎 Searching: ${query}`)

  try {
    const track = await resolveOnlineTrack(query)

    entry.queue.push(track)

    await send(
      threadId,
      `Added to queue: ${track.title}`
    )

    startNextTrack(threadId, entry).catch(console.error)

  } catch (error) {
    console.error('Song search failed:', error.message)

    await send(
      threadId,
      'Could not find a playable matching song.'
    )
  }
}

function skipPlayback(entry) {
  if (!entry) return

  entry.ff?.kill()
  entry.ff = null
}

function stopPlayback(entry) {
  if (!entry) return

  entry.randomMode = false
  entry.ff?.kill()
  entry.ff = null
  entry.queue = []
  entry.current = null
}

async function leaveRoom(threadId) {
  const entry = rooms.get(threadId)

  if (!entry) return

  stopPlayback(entry)

  try {
    await entry.room.disconnect()
  } catch (error) {
    console.warn('Disconnect error:', error.message)
  }

  rooms.delete(threadId)
}

/* ==================================================
   POLLS
================================================== */

async function createPoll(threadId, question) {
  const poll = {
    question,
    yes: 0,
    no: 0,
    voters: new Set(),
    closed: false
  }

  polls.set(threadId, poll)

  await send(
    threadId,
    `📊 Poll: ${question}`,
    {
      buttons: [
        { id: 'poll_yes', label: 'Yes' },
        { id: 'poll_no', label: 'No' }
      ]
    }
  )
}

async function handlePollInteraction(ev) {
  const poll = polls.get(ev.threadId)

  if (!poll || poll.closed) return

  const uid = ev.user?.uid

  if (poll.voters.has(uid)) {
    await send(ev.threadId, 'You already voted.')
    return
  }

  poll.voters.add(uid)

  if (ev.buttonId === 'poll_yes') poll.yes++
  if (ev.buttonId === 'poll_no') poll.no++

  await send(
    ev.threadId,
    `Vote recorded.\nYes: ${poll.yes}\nNo: ${poll.no}`
  )
}


/* ==================================================
   COMMAND HANDLER
================================================== */

async function handleCommand(ev) {
  const parsed = getCommand(ev)

  if (!parsed) return

  const { command, args } = parsed
  const threadId = ev.threadId
  const replyTo = ev.message?.messageId
  const userId = ev.message?.author?.uid || 'unknown'

  try {
    switch (command) {
      case 'help':
        await send(threadId, HELP, { replyTo })
        break

      case 'ping':
        await send(threadId, '🏓 Pong!', {
          replyTo,
          buttons: [
            { id: 'again', label: 'Again' }
          ]
        })
        break

      case 'dice':
        await send(
          threadId,
          `🎲 You rolled ${Math.floor(Math.random() * 6) + 1}`,
          { replyTo }
        )
        break

      case 'coin':
        await send(
          threadId,
          Math.random() < 0.5
            ? '🪙 Heads!'
            : '🪙 Tails!',
          { replyTo }
        )
        break

      case 'ai':
        if (!args) {
          await send(threadId, 'Usage: !ai your question')
          break
        }

        await send(
          threadId,
          await askAI(threadId, userId, args),
          { replyTo }
        )
        break

      case 'resetai':
        aiMemory.delete(`${threadId}:${userId}`)
        await send(threadId, 'AI conversation memory reset.')
        break

      case 'poll':
        if (!args) {
          await send(threadId, 'Usage: !poll question')
          break
        }

        await createPoll(threadId, args)
        break

      case 'close': {
        const poll = polls.get(threadId)

        if (!poll) {
          await send(threadId, 'No active poll.')
          break
        }

        if (!isStaff(ev)) {
          await send(threadId, 'Staff only.')
          break
        }

        poll.closed = true

        await send(
          threadId,
          `Poll closed!\n${poll.question}\nYes: ${poll.yes}\nNo: ${poll.no}`
        )
        break
      }

      case 'rooms': {
        const result = await api('GET', '/live-rooms')

        const list = result.roomList || result.rooms || []

        await send(
          threadId,
          list.length
            ? list.map(room =>
                `${room.threadId || room.id}: ${room.title || room.name || 'Live room'}`
              ).join('\n')
            : 'No live rooms found.'
        )
        break
      }

      case 'join':
        await joinRoom(threadId)

        await send(
          threadId,
          'Joining live room. Audio will be ready shortly.'
        )
        break

      case 'leave':
        await leaveRoom(threadId)
        await send(threadId, 'Left live room.')
        break

      case 'play':
        if (!args) {
          await send(threadId, 'Usage: !play song name')
          break
        }

        await playSong(threadId, args)
        break

      case 'random': {
        const entry = rooms.get(threadId)

        if (!entry) {
          await send(threadId, 'Use !join first.')
          break
        }

        if (args.toLowerCase() === 'off') {
          entry.randomMode = false

          await send(
            threadId,
            'Random mode disabled. Current song will finish.'
          )
          break
        }

        if (!entry.ready) {
          await send(threadId, 'Voice room is not ready yet.')
          break
        }

        entry.randomMode = true
        entry.randomFailures = 0

        await send(
          threadId,
          '🎵 Random music enabled!'
        )

        startNextTrack(threadId, entry).catch(console.error)
        break
      }

      case 'skip': {
        const entry = rooms.get(threadId)

        if (!entry) {
          await send(threadId, 'Use !join first.')
          break
        }

        skipPlayback(entry)

        await send(threadId, '⏭️ Skipping song.')
        break
      }

      case 'stop': {
        const entry = rooms.get(threadId)

        if (!entry) {
          await send(threadId, 'Use !join first.')
          break
        }

        stopPlayback(entry)

        await send(
          threadId,
          '⏹️ Music stopped. Random mode disabled.'
        )
        break
      }

      case 'queue': {
        const entry = rooms.get(threadId)

        if (!entry) {
          await send(threadId, 'Use !join first.')
          break
        }

        const list = entry.queue.map(
          (track, index) =>
            `${index + 1}. ${track.title}`
        )

        await send(
          threadId,
          `Now playing: ${entry.current?.title || 'Nothing'}\n\n` +
          (list.length ? list.join('\n') : 'Queue is empty.')
        )
        break
      }

      default:
        await send(threadId, 'Unknown command. Use !help.')
    }

  } catch (error) {
    console.error('Command error:', command, error.message)

    await send(
      threadId,
      `Command failed: ${error.message}`
    ).catch(() => {})
  }
}

/* ==================================================
   EVENT HANDLER
================================================== */

async function handleEvent(ev) {
  try {
    switch (ev.type) {
      case 'message':
        await handleCommand(ev)
        break

      case 'interaction':
        if (ev.buttonId === 'again') {
          await send(
            ev.threadId,
            `Pong, ${ev.user?.nickname || 'friend'}!`
          )

          await edit(
            ev.threadId,
            ev.messageId,
            { removeButtons: true }
          ).catch(() => {})
        }

        if (
          ev.buttonId === 'poll_yes' ||
          ev.buttonId === 'poll_no'
        ) {
          await handlePollInteraction(ev)
        }
        break

      case 'room.ready': {
        const entry = rooms.get(ev.threadId)

        if (entry) {
          await publishAudio(entry)
        }
        break
      }

      case 'room.end':
      case 'room.kicked':
        await leaveRoom(ev.threadId)
        break

      case 'thread.added':
        await send(
          ev.threadId,
          '🇵🇰 Welcome to Pakistan Community! Use !help to see my commands.'
        )
        break

      case 'ping':
        console.log('Anarchy verification ping received')
        break
    }

  } catch (error) {
    console.error('Event error:', error.message)
  }
}

/* ==================================================
   LONG POLLING
================================================== */

async function pollEvents() {
  while (true) {
    try {
      const query = cursor === null
        ? '?wait=25&limit=100'
        : `?after=${encodeURIComponent(cursor)}&wait=25&limit=100`

      const result = await api('GET', `/events${query}`)

      cursor = result.cursor ?? cursor

      const events = result.eventList || []

      for (const ev of events) {
        await handleEvent(ev)
      }

      if (!events.length) {
        await new Promise(resolve => setTimeout(resolve, 1000))
      }

    } catch (error) {
      console.error('Polling error:', error.message)

      await new Promise(resolve => setTimeout(resolve, 3000))
    }
  }
}

/* ==================================================
   START BOT
================================================== */

async function startBot() {
  const me = await api('GET', '/me')

  console.log(
    `Bot online: ${me.bot?.name || 'Bot'}`
  )

  console.log(
    `Chats connected: ${(me.threadList || []).length}`
  )

  await api('PATCH', '/me', {
    status: 'Type !help for commands'
  }).catch(error => {
    console.warn('Status update failed:', error.message)
  })

  await pollEvents()
}

startBot().catch(error => {
  console.error('Fatal startup error:', error)
  process.exit(1)
})
