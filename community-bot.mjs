
// Bot — Anarchy Community Bot
// Node.js 20+
// Long polling — webhook must remain empty.
// Online music search and streaming through yt-dlp + FFmpeg.

import {
  existsSync,
  readFileSync,
  writeFileSync
} from 'node:fs'

import { spawn } from 'node:child_process'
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

if (!TOKEN) {
  console.error('ERROR: Set BOT_TOKEN in Render environment variables.')
  process.exit(1)
}

const STAFF = new Set([100, 101, 102])

const sleep = ms =>
  new Promise(resolve => setTimeout(resolve, ms))

// --------------------------------------------------

// --------------------------------------------------
// HEALTH CHECK + PROTECTED BOT ID + TOOL CHECK
// --------------------------------------------------

createServer(async (req, res) => {
  if (req.url === '/' || req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' })
    return res.end('Bot is online')
  }

  let url

  try {
    url = new URL(req.url, `http://${req.headers.host}`)
  } catch {
    res.writeHead(400)
    return res.end('Bad request')
  }

  const lookupKey = process.env.BOT_ID_LOOKUP_KEY
  const suppliedKey = url.searchParams.get('key')

  if (
    url.pathname === '/check-tools' &&
    req.method === 'GET'
  ) {
    if (!lookupKey || suppliedKey !== lookupKey) {
      res.writeHead(403)
      return res.end('Forbidden')
    }

    const check = command => new Promise(resolve => {
      const args = command === 'ffmpeg' ? ['-version'] : ['--version']
const child = spawn(command, args)
      let output = ''

      child.stdout.on('data', data => {
        output += data.toString()
      })

      child.stderr.on('data', data => {
        output += data.toString()
      })

      child.on('error', error => {
        resolve(`ERROR: ${error.message}`)
      })

      child.on('close', code => {
        resolve(
          code === 0
            ? output.trim()
            : `FAILED: ${output.trim()}`
        )
      })
    })

    const results = {
      ytDlp: await check('yt-dlp'),
      ffmpeg: await check('ffmpeg')
    }

    res.writeHead(200, {
      'Content-Type': 'application/json'
    })

    return res.end(JSON.stringify(results, null, 2))
  }

  if (
    url.pathname === '/bot-id' &&
    req.method === 'GET'
  ) {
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
  return res.end('Not found')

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
    help: 'Commands: !help, !ping, !dice, !coin, !poll <question>, !close, !rooms, !join, !leave, !ai <question>, !play <song>, !skip, !stop, !queue',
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
    joined: 'Joined the room. Use !play <song> to play music.',
    joinFail: c => `Could not join (${c}). Use !join inside a live room.`,
    notInRoom: 'I am not in this room. Use !join here first.',
    notReady: 'Still getting permission to speak. Try again shortly.',
    needSong: 'Usage: !play <song name>',
    searching: n => `🔎 Searching online for: ${n}`,
    playing: n => `▶️ Now playing: ${n}`,
    queued: n => `➕ Added to queue: ${n}`,
    queueEmpty: 'The music queue is empty.',
    queueTitle: '🎵 Music queue',
    skipped: '⏭️ Skipped.',
    stopped: '⏹️ Music stopped and queue cleared.',
    searchFail: 'Could not find that song. Try another search.',
    streamFail: 'Could not play this stream. Please try another song.',
    left: 'Left the room.'
  },

  es: {
    status: 'Escribe !help',
    hello: t => `¡Hola, ${t}! Escribe !help para ver los comandos.`,
    help: 'Comandos: !help, !ping, !dice, !coin, !poll <pregunta>, !close, !rooms, !join, !leave, !ai <pregunta>, !play <canción>, !skip, !stop, !queue',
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
    joined: 'Entré a la sala. Usa !play <canción>.',
    joinFail: c => `No pude entrar (${c}). Usa !join en una sala en vivo.`,
    notInRoom: 'No estoy en esta sala. Usa !join primero.',
    notReady: 'Aún no tengo permiso para hablar. Intenta otra vez.',
    needSong: 'Uso: !play <nombre de canción>',
    searching: n => `🔎 Buscando: ${n}`,
    playing: n => `▶️ Sonando: ${n}`,
    queued: n => `➕ Añadido a la cola: ${n}`,
    queueEmpty: 'La cola está vacía.',
    queueTitle: '🎵 Cola de música',
    skipped: '⏭️ Saltado.',
    stopped: '⏹️ Música detenida.',
    searchFail: 'No se encontró la canción.',
    streamFail: 'No se pudo reproducir esta canción.',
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
  if (!activeEventId) return randomUUID()

  const safeId = String(activeEventId)
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 48)

  return `${safeId}_${activeSendIndex++}`.slice(0, 64)
}

// --------------------------------------------------
// API CLIENT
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
        const delay = Number(res.headers.get('retry-after')) || 2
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

  throw Object.assign(new Error('Too many API retries'), { request })
}

// --------------------------------------------------
// MESSAGE FUNCTIONS
// --------------------------------------------------

async function send(threadId, content, options = {}) {
  if (!threadId) {
    throw new Error('Cannot send message: threadId is missing')
  }

  const body = { content }

  if (options.buttons) body.buttons = options.buttons
  if (options.replyTo) body.replyMessageId = options.replyTo

  return api(
    'POST',
    `/threads/${encodeURIComponent(threadId)}/messages`,
    body,
    { 'Idempotency-Key': nextIdempotencyKey() }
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

// --------------------------------------------------
// ONLINE SONG SEARCH
// --------------------------------------------------

async function resolveOnlineTrack(query) {
  const errors = []
  const candidates = []
  const requested = query.trim()

  if (!requested) {
    throw new Error('Please provide a song name')
  }

  // --------------------------------------------------
  // HELPERS
  // --------------------------------------------------

  function normalize(text) {
    return String(text || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/&/g, ' and ')
      .replace(/\b(feat|featuring|ft)\b/g, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
  }

  function tokens(text) {
    return normalize(text)
      .split(/\s+/)
      .filter(word => word.length > 1)
  }

  function similarity(a, b) {
    a = normalize(a)
    b = normalize(b)

    if (!a || !b) return 0
    if (a === b) return 1
    if (a.includes(b) || b.includes(a)) return 0.92

    const aa = tokens(a)
    const bb = tokens(b)

    if (!aa.length || !bb.length) return 0

    const matched = aa.filter(word => bb.includes(word)).length

    return matched / Math.max(aa.length, bb.length)
  }

  function scoreTrack(track) {
    const title = track.title || ''
    const artist = track.artist || ''
    const combined = `${title} ${artist} ${track.album || ''}`

    const queryTokens = tokens(requested)
    const combinedTokens = tokens(combined)
    const titleTokens = tokens(title)

    if (!queryTokens.length || !titleTokens.length) {
      return 0
    }

    const matched = queryTokens.filter(word =>
      combinedTokens.includes(word)
    ).length

    const coverage = matched / queryTokens.length

    const titleSimilarity = similarity(
      requested,
      `${title} ${artist}`
    )

    const titleCoverage =
      queryTokens.filter(word => titleTokens.includes(word)).length /
      queryTokens.length

    let score =
      coverage * 0.55 +
      titleSimilarity * 0.25 +
      titleCoverage * 0.20

    const queryNormalized = normalize(requested)
    const resultNormalized = normalize(combined)

    if (resultNormalized.includes(queryNormalized)) {
      score += 0.12
    }

    const variants = [
      'remix',
      'cover',
      'live',
      'slowed',
      'speed up',
      'sped up',
      'nightcore',
      'instrumental',
      'karaoke',
      'acoustic',
      'tribute',
      'reverb',
      '8d audio',
      'bass boosted'
    ]

    const queryHasVariant = variants.some(variant =>
      queryNormalized.includes(normalize(variant))
    )

    if (!queryHasVariant) {
      for (const variant of variants) {
        if (resultNormalized.includes(normalize(variant))) {
          score -= 0.22
        }
      }
    }

    return Math.max(0, Math.min(1, score))
  }

  function addCandidate(track) {
    if (!track || !track.title) return

    const score = scoreTrack(track)

    candidates.push({
      ...track,
      score
    })

    console.log(
      `Music candidate: ${track.title} | ` +
      `${track.artist || 'Unknown artist'} | ` +
      `Match: ${Math.round(score * 100)}%`
    )
  }

  async function getJson(url, headers = {}) {
    const response = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(20000)
    })

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`)
    }

    return response.json()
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

      child.on('error', error => {
        reject(error)
      })

      child.on('close', code => {
        if (code !== 0 || !stdout.trim()) {
          reject(new Error(
            stderr.slice(0, 1500) || 'Search failed'
          ))
          return
        }

        resolve(stdout.trim())
      })
    })
  }

  async function getStreamUrl(webpageUrl) {
    const result = await runYtDlp([
      '--no-warnings',
      '--no-playlist',
      '-f',
      'bestaudio',
      '-g',
      webpageUrl
    ])

    const url = result.split('\n')[0].trim()

    if (!/^https?:\/\//i.test(url)) {
      throw new Error('Invalid audio stream')
    }

    return url
  }
  // --------------------------------------------------
  // 0. YOUTUBE MUSIC (PRIORITY SEARCH)
  // --------------------------------------------------

  try {
    console.log('Searching YouTube Music:', requested)

    const musicSearchUrl =
      `https://music.youtube.com/search?q=${encodeURIComponent(requested)}#songs`

    const result = await runYtDlp([
      '--no-warnings',
      '--no-playlist',
      '--flat-playlist',
      '--dump-single-json',
      musicSearchUrl
    ])

    const info = JSON.parse(result)

    for (const track of info.entries || [info]) {
      const webpageUrl =
        track.webpage_url ||
        track.url ||
        (track.id
          ? `https://music.youtube.com/watch?v=${track.id}`
          : '')

      addCandidate({
        title: track.title || '',
        artist: track.artist || track.uploader || track.channel || '',
        album: track.album || '',
        source: 'YouTube Music',
        webpageUrl
      })
    }
  } catch (error) {
    errors.push(`YouTube Music: ${error.message}`)
    console.warn('YouTube Music failed:', error.message)
      }
  
  // --------------------------------------------------
  // 1. AUDIUS
  // --------------------------------------------------

  try {
    console.log('Searching Audius:', requested)

    const url =
      `https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(requested)}&limit=10`

    const search = await getJson(url, {
      'X-Audius-API-Key': process.env.AUDIUS_API_KEY || ''
    })

    for (const track of search.data || []) {
      addCandidate({
        title: track.title,
        artist: track.user?.name || '',
        source: 'Audius',
        webpageUrl: track.permalink
          ? `https://audius.co${track.permalink}`
          : `https://audius.co`
        ,
        directUrl:
          `https://api.audius.co/v1/tracks/${encodeURIComponent(track.id)}/stream`
      })
    }
  } catch (error) {
    errors.push(`Audius: ${error.message}`)
    console.warn('Audius failed:', error.message)
  }

  // --------------------------------------------------
  // 2. JAMENDO
  // --------------------------------------------------

  try {
    console.log('Searching Jamendo:', requested)

    const clientId = process.env.JAMENDO_CLIENT_ID

    if (!clientId) {
      throw new Error('JAMENDO_CLIENT_ID missing')
    }

    const params = new URLSearchParams({
      client_id: clientId,
      format: 'json',
      limit: '10',
      search: requested,
      audioformat: 'mp32'
    })

    const search = await getJson(
      `https://api.jamendo.com/v3.0/tracks/?${params}`
    )

    for (const track of search.results || []) {
      addCandidate({
        title: track.name,
        artist: track.artist_name || '',
        album: track.album_name || '',
        source: 'Jamendo',
        webpageUrl: track.shareurl || track.audio,
        directUrl: track.audio
      })
    }
  } catch (error) {
    errors.push(`Jamendo: ${error.message}`)
    console.warn('Jamendo failed:', error.message)
  }

  // --------------------------------------------------
  // 3. INTERNET ARCHIVE
  // --------------------------------------------------

  try {
    console.log('Searching Internet Archive:', requested)

    const params = new URLSearchParams({
      q: `mediatype:audio AND ${requested}`,
      fl: 'identifier,title',
      rows: '10',
      output: 'json'
    })

    const search = await getJson(
      `https://archive.org/advancedsearch.php?${params}`
    )

    for (const item of search.response?.docs || []) {
      try {
        const metadata = await getJson(
          `https://archive.org/metadata/${encodeURIComponent(item.identifier)}`
        )

        const files = metadata.files || []

        const audioFile = files.find(file =>
          /\.(mp3|ogg|wav|m4a)$/i.test(file.name || '') &&
          Number(file.size || 0) > 10000
        )

        if (!audioFile) continue

        const audioUrl =
          `https://archive.org/download/${encodeURIComponent(item.identifier)}/` +
          audioFile.name.split('/').map(encodeURIComponent).join('/')

        addCandidate({
          title: item.title,
          artist: '',
          source: 'Internet Archive',
          webpageUrl: `https://archive.org/details/${item.identifier}`,
          directUrl: audioUrl
        })
      } catch (error) {
        errors.push(`Archive item: ${error.message}`)
      }
    }
  } catch (error) {
    errors.push(`Archive: ${error.message}`)
    console.warn('Archive failed:', error.message)
  }

  // --------------------------------------------------
  // 4. BANDCAMP
  // --------------------------------------------------

  try {
    console.log('Searching Bandcamp:', requested)

    const result = await runYtDlp([
      '--no-warnings',
      '--no-playlist',
      '--flat-playlist',
      '--dump-single-json',
      `bandcampsearch10:${requested}`
    ])

    const info = JSON.parse(result)

    for (const track of info.entries || [info]) {
      addCandidate({
        title: track.title || '',
        artist: track.artist || track.uploader || '',
        source: 'Bandcamp',
        webpageUrl: track.webpage_url || track.url
      })
    }
  } catch (error) {
    errors.push(`Bandcamp: ${error.message}`)
    console.warn('Bandcamp failed:', error.message)
  }

  // --------------------------------------------------
  // 5. SOUNDCLOUD
  // --------------------------------------------------

  try {
    console.log('Searching SoundCloud:', requested)

    const result = await runYtDlp([
      '--no-warnings',
      '--no-playlist',
      '--flat-playlist',
      '--dump-single-json',
      `scsearch10:${requested}`
    ])

    const info = JSON.parse(result)

    for (const track of info.entries || [info]) {
      addCandidate({
        title: track.title || '',
        artist: track.artist || track.uploader || '',
        source: 'SoundCloud',
        webpageUrl: track.webpage_url || track.url
      })
    }
  } catch (error) {
    errors.push(`SoundCloud: ${error.message}`)
    console.warn('SoundCloud failed:', error.message)
  }

  // --------------------------------------------------
  // 6. YOUTUBE
  // --------------------------------------------------

  try {
    console.log('Searching YouTube:', requested)

    const result = await runYtDlp([
      '--no-warnings',
      '--no-playlist',
      '--flat-playlist',
      '--dump-single-json',
      `ytsearch10:${requested}`
    ])

    const info = JSON.parse(result)

    for (const track of info.entries || [info]) {
      addCandidate({
        title: track.title || '',
        artist: track.artist || track.uploader || track.channel || '',
        source: 'YouTube',
        webpageUrl: track.webpage_url || track.url
      })
    }
  } catch (error) {
    errors.push(`YouTube: ${error.message}`)
    console.warn('YouTube failed:', error.message)
  }

    // --------------------------------------------------
  // MATCH, RANK AND TRY PLAYBACK WITH FALLBACK
  // --------------------------------------------------

  candidates.sort((a, b) => b.score - a.score)

  console.log('Music search results:', candidates.length)

  for (const candidate of candidates.slice(0, 10)) {
    console.log(
      `Ranked: ${candidate.title} | ` +
      `${candidate.source} | ` +
      `${Math.round(candidate.score * 100)}%`
    )
  }

  const playableCandidates = candidates.filter(candidate =>
    candidate.score >= 0.68
  )

  if (!playableCandidates.length) {
    throw new Error(
      'Could not find a close enough match for: ' + requested
    )
  }

  // Avoid repeatedly trying many results from the same
  // blocked provider.
  const sourceAttempts = new Map()

  const MAX_ATTEMPTS_PER_SOURCE = 2

  for (const candidate of playableCandidates) {
    const source = candidate.source || 'Unknown'

    const attempts = sourceAttempts.get(source) || 0

    if (attempts >= MAX_ATTEMPTS_PER_SOURCE) {
      continue
    }

    sourceAttempts.set(source, attempts + 1)

    console.log(
      'Trying playback:',
      candidate.title,
      source,
      Math.round(candidate.score * 100) + '%'
    )

    try {
      let streamUrl = candidate.directUrl || ''

      // --------------------------------------------------
      // AUDIUS STREAM
      // --------------------------------------------------

      if (source === 'Audius' && streamUrl) {
        const response = await fetch(streamUrl, {
          headers: {
            'X-Audius-API-Key':
              process.env.AUDIUS_API_KEY || ''
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(20000)
        })

        if (!response.ok) {
          throw new Error(
            `Audius stream HTTP ${response.status}`
          )
        }

        streamUrl = response.url
      }

      // --------------------------------------------------
      // OTHER DIRECT AUDIO SOURCES
      // --------------------------------------------------

      if (
        streamUrl &&
        !/^https?:\/\//i.test(streamUrl)
      ) {
        streamUrl = ''
      }

      // --------------------------------------------------
      // YT-DLP STREAM EXTRACTION
      // --------------------------------------------------

      if (!streamUrl && candidate.webpageUrl) {
        streamUrl = await getStreamUrl(
          candidate.webpageUrl
        )
      }

      if (!/^https?:\/\//i.test(streamUrl || '')) {
        throw new Error(
          'Selected result has no playable audio stream'
        )
      }

      console.log(
        'Playback source selected:',
        candidate.title,
        source
      )

      return {
        title: candidate.title,
        url: streamUrl,
        webpageUrl: candidate.webpageUrl,
        source,
        matchScore: candidate.score
      }

    } catch (error) {
      console.warn(
        'Playback candidate failed:',
        candidate.title,
        source,
        error.message
      )

      // Continue to the next candidate instead of
      // stopping after the first playback failure.
    }
  }

  throw new Error(
    `Found matching songs, but none could be played: ${requested}`
  )
}// --------------------------------------------------
// JOIN LIVE ROOM
// --------------------------------------------------

async function joinRoom(threadId) {

async function joinRoom(threadId) {
  if (rooms.has(threadId)) return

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

  if (!entry || entry.ready) return

  await entry.connecting

  entry.source = new lk.AudioSource(SAMPLE_RATE, 1)

  entry.track = lk.LocalAudioTrack.createAudioTrack(
    'music',
    entry.source
  )

  const options = new lk.TrackPublishOptions()
  options.source = lk.TrackSource.SOURCE_MICROPHONE

  await entry.room.localParticipant.publishTrack(
    entry.track,
    options
  )

  entry.ready = true

  console.log('Audio ready in room:', threadId)
}

// --------------------------------------------------
// PLAY ONLINE STREAM
// --------------------------------------------------

async function playStream(entry, track) {
  if (!entry.ready || !entry.source) {
    throw new Error('Audio source is not ready')
  }

  const ff = spawn(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel', 'error',
      '-re',
      '-i', track.url,
      '-vn',
      '-f', 's16le',
      '-ar', String(SAMPLE_RATE),
      '-ac', '1',
      'pipe:1'
    ],
    {
      stdio: ['ignore', 'pipe', 'pipe']
    }
  )

  entry.ff = ff

  let stderr = ''
  let buffer = Buffer.alloc(0)

  ff.stderr.on('data', chunk => {
    stderr += chunk.toString()
  })

  try {
    for await (const chunk of ff.stdout) {
      if (entry.ff !== ff) break

      buffer = Buffer.concat([buffer, chunk])

      while (buffer.length >= FRAME * 2) {
        if (entry.ff !== ff) break

        const pcm = new Int16Array(FRAME)

        for (let i = 0; i < FRAME; i++) {
          pcm[i] = buffer.readInt16LE(i * 2)
        }

        buffer = buffer.subarray(FRAME * 2)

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

    const exitCode = await new Promise(resolve => {
      if (ff.exitCode !== null) return resolve(ff.exitCode)
      ff.once('close', resolve)
    })

    if (entry.ff === ff && exitCode !== 0) {
      throw new Error(stderr.slice(0, 1000) || 'FFmpeg playback failed')
    }

  } finally {
    if (entry.ff === ff) entry.ff = null
    ff.kill()
  }
}

// --------------------------------------------------
// QUEUE MANAGER
// --------------------------------------------------


async function startNextTrack(threadId, entry) {
  if (entry.starting || entry.ff) return

  entry.starting = true

  try {
    while (rooms.get(threadId) === entry) {
      // Play normal queued songs first
      if (entry.queue.length === 0 && entry.randomMode) {
        if (entry.randomFailures >= 3) {
          entry.randomMode = false

          await send(
            threadId,
            '⚠️ Random music stopped after 3 failed searches.'
          ).catch(() => {})

          break
        }

        const randomSongs = [
          'Atif Aslam Dil Diyan Gallan',
          'Arijit Singh Kesariya',
          'Alan Walker Faded',
          'Sajjad Ali Lagaya Dil',
          'Rahat Fateh Ali Khan Zaroori Tha',
          'AP Dhillon Excuses',
          'Sidhu Moose Wala 295',
          'Shubh Cheques',
          'Ali Zafar Jhoom',
          'Nusrat Fateh Ali Khan Tumhe Dillagi',
          'Karan Aujla Softly',
          'Arijit Singh Channa Mereya',
          'Yo Yo Honey Singh Blue Eyes',
          'Jubin Nautiyal Lut Gaye',
          'Badshah DJ Waley Babu',
          'The Weeknd Blinding Lights',
          'Ed Sheeran Perfect',
          'Imagine Dragons Believer',
          'Justin Bieber Baby',
          'Marshmello Alone'
        ]

        const query =
          randomSongs[Math.floor(Math.random() * randomSongs.length)]

        console.log('Random music search:', query)

        try {
          const track = await resolveOnlineTrack(query)

          if (!track) {
            throw new Error('No track found')
          }

          entry.queue.push(track)
          entry.randomFailures = 0

        } catch (error) {
          entry.randomFailures++

          console.warn(
            'Random music search failed:',
            error.message
          )

          await new Promise(resolve => setTimeout(resolve, 2000))

          continue
        }
      }

      if (entry.queue.length === 0) {
        break
      }

      const track = entry.queue.shift()

      entry.current = track
      entry.starting = false

      await send(
        threadId,
        T.playing(track.title)
      ).catch(error => {
        console.warn(
          'Now playing message failed:',
          error.message
        )
      })

      try {
        await playStream(entry, track)

      } catch (error) {
        console.error(
          'Online playback failed:',
          error.message
        )

        await send(
          threadId,
          T.streamFail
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

// --------------------------------------------------
// COMMAND HANDLER
// --------------------------------------------------

case 'random': {
  const entry = rooms.get(threadId)

  if (!entry) {
    await send(threadId, T.notInRoom, { replyTo })
    break
  }

  if (!entry.ready) {
    await send(threadId, T.notReady, { replyTo })
    break
  }

  if (commandText.toLowerCase() === 'off') {
    entry.randomMode = false

    await send(
      threadId,
      '🔇 Random music mode disabled. Current song will finish.'
    )

    break
  }

  if (entry.randomMode) {
    await send(
      threadId,
      '🎵 Random music is already enabled.'
    )

    break
  }

  entry.randomMode = true
  entry.randomFailures = 0

  await send(
    threadId,
    '🎵 Random music enabled! Bot will keep playing songs automatically.'
  )

  startNextTrack(threadId, entry).catch(error => {
    console.error('Random music playback error:', error)
  })

  break
}


// --------------------------------------------------
// Bot OPENAI AI ENGINE
// --------------------------------------------------

const aiMemory = new Map()
const aiCooldown = new Map()

async function askBotAI(threadId, userId, question) {
  const apiKey = process.env.OPENAI_API_KEY

  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is missing')
  }

  const model = process.env.OPENAI_MODEL

  if (!model) {
    throw new Error('OPENAI_MODEL is missing')
  }

  const memoryKey = `${threadId}:${userId}`
  const history = aiMemory.get(memoryKey) || []

  const input = [
    ...history,
    {
      role: 'user',
      content: question
    }
  ]

  const response = await fetch(
    'https://api.openai.com/v1/responses',
    {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model,
        instructions: `
You are Bot, the friendly AI assistant of Community.

Your main language is English.
Understand English, Urdu and Roman Urdu.
Reply in the same language the user uses.

Be friendly, intelligent, respectful and helpful.
Answer questions naturally.
Keep simple answers short and explain complex topics clearly.
Never pretend to be human.
        `,
        input,
        max_output_tokens: 450
      })
    }
  )

  const data = await response.json()

  if (!response.ok) {
    throw new Error(
      data.error?.message || 'OpenAI request failed'
    )
  }

  const answer = (data.output || [])
    .flatMap(item => item.content || [])
    .find(item => item.type === 'output_text')
    ?.text

  if (!answer) {
    throw new Error('OpenAI returned an empty answer')
  }

  aiMemory.set(
    memoryKey,
    [
      ...input,
      {
        role: 'assistant',
        content: answer
      }
    ].slice(-8)
  )

  if (aiMemory.size > 200) {
    aiMemory.delete(aiMemory.keys().next().value)
  }

  return answer
}

async function onMessage(ev) {
  const cmd = ev.command
  if (!cmd) return

  const threadId = ev.threadId
  const replyTo = ev.message?.messageId

  if (!threadId) {
    throw new Error('Message event is missing threadId')
  }

  const command = String(cmd.name || '').toLowerCase()
  const commandText = String(cmd.text || '').trim()

  switch (command) {

    case 'help':
      await send(threadId, HELP_TEXT, { replyTo })
      break

    case 'ping':
      await send(threadId, T.pong, {
        replyTo,
        buttons: [{ id: 'again', label: T.again }]
      })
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
      const question = commandText.slice(0, 200)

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
        throw new Error('Poll message ID was missing')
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

      await edit(threadId, target, {
        content: T.closed(poll.question, yes, no),
        removeButtons: true
      }).catch(async error => {
        if (error.code !== 'edit_window_closed') throw error

        await edit(threadId, target, { removeButtons: true })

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
        await send(threadId, T.joined, { replyTo })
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
      await send(threadId, T.left, { replyTo })
      break

    // --------------------------------------------------
    // Bot OPENAI AI COMMAND
    // --------------------------------------------------

    
case 'ai': {
  const question = commandText
  const userId = ev.user?.uid || ev.message?.author?.uid

  if (!question) {
    await send(
      threadId,
      'Ask Bot something! Example: !ai Tell me about Pakistan',
      { replyTo }
    )
    break
  }

  if (!userId) {
    await send(threadId, 'Could not identify the user.', { replyTo })
    break
  }

  const cooldownKey = `${threadId}:${userId}`
  const lastUsed = aiCooldown.get(cooldownKey) || 0

  if (Date.now() - lastUsed < 6000) {
    await send(
      threadId,
      'Please wait a few seconds before asking again.',
      { replyTo }
    )
    break
  }

  aiCooldown.set(cooldownKey, Date.now())

  try {
    const answer = await askBotAI(threadId, userId, question)
    await send(threadId, answer, { replyTo })
  } catch (error) {
    console.error('Bot AI failed:', error.message)
    await send(
      threadId,
      'Sorry, Bot AI is temporarily unavailable.',
      { replyTo }
    )
  }

  break
}

    // --------------------------------------------------
    // ONLINE MUSIC SEARCH AND PLAY
    // --------------------------------------------------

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

      if (!commandText) {
        await send(threadId, T.needSong, { replyTo })
        break
      }

      await send(
        threadId,
        T.searching(commandText),
        { replyTo }
      )

      try {
        const track = await resolveOnlineTrack(commandText)

        entry.queue.push(track)

        if (entry.ff || entry.starting || entry.current) {
          await send(threadId, T.queued(track.title), { replyTo })
        } else {
          await send(threadId, T.playing(track.title), { replyTo })
        }

        startNextTrack(threadId, entry).catch(error => {
          console.error('Queue playback error:', error)
        })

      } catch (error) {
        console.error('Online song search failed:', error.message)
        await send(threadId, T.searchFail, { replyTo })
      }

      break
    }

    case 'skip': {
      const entry = rooms.get(threadId)

      if (!entry) {
        await send(threadId, T.notInRoom, { replyTo })
        break
      }

      if (!entry.ff && !entry.current) {
        await send(threadId, T.queueEmpty, { replyTo })
        break
      }

      skipPlayback(entry)

      await send(threadId, T.skipped, { replyTo })

      startNextTrack(threadId, entry).catch(error => {
        console.error('Skip playback error:', error)
      })

      break
    }

    case 'queue': {
      const entry = rooms.get(threadId)

      if (!entry) {
        await send(threadId, T.notInRoom, { replyTo })
        break
      }

      const lines = []

      if (entry.current) {
        lines.push(`▶️ ${entry.current.title}`)
      }

      entry.queue.forEach((track, index) => {
        lines.push(`${index + 1}. ${track.title}`)
      })

      await send(
        threadId,
        lines.length
          ? `${T.queueTitle}:\n${lines.join('\n')}`
          : T.queueEmpty,
        { replyTo }
      )

      break
    }

    case 'stop': {
      const entry = rooms.get(threadId)

      if (!entry) {
        await send(threadId, T.notInRoom, { replyTo })
        break
      }

      stopPlayback(entry)

      await send(threadId, T.stopped, { replyTo })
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
    await send(ev.threadId, T.pongTo(who))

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

    await edit(ev.threadId, ev.messageId, {
      content: T.poll(poll.question, yes, no)
    }).catch(async error => {
      if (error.code !== 'edit_window_closed') throw error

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
  console.error(`EVENT FAILED: ${ev.type}`, {
    message: error.message,
    status: error.status,
    code: error.code,
    field: error.field,
    request: error.request,
    details: error.details
  })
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

try {
  await api('PATCH', '/me', { status: STATUS_TEXT })
  console.log('Bot status updated.')
} catch (error) {
  console.warn('Status update failed:', error.message)
}

// --------------------------------------------------
// MAIN POLLING LOOP
// --------------------------------------------------

let after = ''

if (existsSync(CURSOR_FILE)) {
  after = readFileSync(CURSOR_FILE, 'utf8').trim()
}

console.log('Bot polling started.')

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
    } finally {
      activeEventId = null
      activeSendIndex = 0
    }
  }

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
