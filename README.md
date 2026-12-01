🇵🇰 Anarchy Community Bot

A multifunctional community bot built using the official Anarchy Community Bot API.

✨ Features

- Automatic welcome messages when added to a chat
- Ping command with interactive button
- Dice rolling
- Coin flipping
- Interactive Yes/No polls
- Staff-only poll closing
- Live room listing
- Join and leave live rooms
- Music playback in live rooms
- English and Spanish language support

🤖 Commands

Command| Description
"!help"| Show available commands
"!ping"| Check bot response
"!dice"| Roll a dice
"!coin"| Flip a coin
"!poll <question>"| Create a poll
"!close"| Close a poll (staff only)
"!rooms"| List live rooms
"!join"| Join a live room
"!leave"| Leave a live room
"!tracks"| List available music
"!play <track>"| Play a music track
"!stop"| Stop music

📋 Requirements

- Node.js 20 or newer
- Anarchy Community Bot token
- FFmpeg for music playback

⚙️ Installation

Install dependencies:

npm install

Start the bot:

npm start

🔑 Environment Variables

Variable| Description
BOT_TOKEN| Community Bot authentication token
BOT_LANG| Bot language: en or es
MUSIC_DIR| Music folder location
PORT| Health-check server port

Never publish your actual bot token or private credentials.

🎵 Music Setup

Place supported audio files in the "music" folder.

Supported formats:

- MP3
- OGG
- OPUS
- WAV
- FLAC
- M4A

FFmpeg must be installed and available on PATH.

📡 Event Handling

This bot uses Anarchy long polling.

Webhook mode must be disabled.

The bot receives commands, mentions and replies by default. Reading all chat messages requires the additional permission granted by the Agent.

🚀 Deployment

The repository includes Docker and Render configuration.

Recommended deployment:

- Build: Docker
- Start: "npm start"
- Health endpoint: "/health"
- Environment variable: "BOT_TOKEN"

🎧 Live Room Limitations

The bot can publish microphone audio in live rooms.

It cannot hear participants or publish screen sharing or video.

📜 License

For community use and development.
