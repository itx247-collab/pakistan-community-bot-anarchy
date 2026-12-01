🇵🇰 Anarchy Community Bot

A multifunctional community bot built for Anarchy communities using the Anarchy Bot API.

✨ Features

- Automatic welcome messages
- Ping and dice commands
- Coin flip
- Interactive polls
- Staff-only poll closing
- Live room listing
- Join and leave live rooms
- Music playback in live rooms
- English and Spanish language support

📋 Requirements

- Node.js 20 or newer
- Anarchy Community Bot token
- FFmpeg for music playback

⚙️ Installation

1. Clone or download this repository.
2. Install dependencies:

npm install

3. Configure your environment variables.
4. Start the bot:

npm start

🔑 Environment Variables

Variable| Description
BOT_TOKEN| Your bot authentication token
BOT_LANG| Bot language ("en" or "es")
MUSIC_DIR| Music folder location
PORT| Health-check server port

Keep your bot token private. Never upload it to GitHub.

🤖 Commands

Command| Function
!help| Show commands
!ping| Check bot response
!dice| Roll a dice
!coin| Flip a coin
!poll| Create a poll
!close| Close a poll (staff only)
!rooms| List live rooms
!join| Join a live room
!leave| Leave a live room
!tracks| List music
!play| Play a music track
!stop| Stop music

🎵 Music Setup

Place supported audio files inside the "music" folder.

Supported formats:

- MP3
- OGG
- OPUS
- WAV
- FLAC
- M4A

Music playback requires FFmpeg.

🚀 Deployment

This bot can run on a Node.js hosting service.

Recommended settings:

- Build command: "npm install"
- Start command: "npm start"
- Node.js: 20+

Add "BOT_TOKEN" through your hosting provider's environment settings.

📡 Event Handling

This bot uses long polling to receive events.

Important: Webhook mode must be disabled for this bot.

📜 License

For community use and development.
