# Vroomy FFmpeg Microservice

A zero-cost, open-source video processing microservice for the `Vroomy draft 3.2` n8n workflow system.

## 🚀 1-Click Free Deployment on Render.com

1. Push this folder to a GitHub repository.
2. Go to [Render Dashboard](https://dashboard.render.com/) and click **New +** -> **Web Service**.
3. Connect your GitHub repository.
4. Select **Docker** as the Runtime.
5. Choose the **Free** instance tier.
6. Click **Create Web Service**.

Render will automatically build the Docker container with FFmpeg preinstalled and give you a public URL (e.g. `https://vroomy-ffmpeg.onrender.com`).

## 📡 API Usage

### `GET /`
Health check endpoint.

### `POST /render`
Accepts a JSON payload from n8n and returns the final rendered 9:16 MP4 video.

#### Request Body
```json
{
  "contentId": "VROOMY-2026-08-001",
  "scenes": [
    { "videoUrl": "https://supabase-url.../scene0.mp4" },
    { "videoUrl": "https://supabase-url.../scene1.mp4" }
  ],
  "voiceoverUrl": "https://supabase-url.../voice.mp3",
  "subtitlesAss": "[Script Info]..."
}
```
