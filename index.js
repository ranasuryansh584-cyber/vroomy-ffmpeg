const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { exec, execSync } = require('child_process');
const axios = require('axios');

const app = express();
app.use(cors());
app.use(express.json({ limit: '100mb' }));

const PORT = process.env.PORT || 3000;

// Health check
app.get('/', (req, res) => {
  res.json({ status: 'ok', service: 'Vroomy FFmpeg Microservice v2.0 (Edge TTS Built-in)' });
});

// Helper to download file
async function downloadFile(url, destPath) {
  const writer = fs.createWriteStream(destPath);
  const response = await axios({
    url,
    method: 'GET',
    responseType: 'stream',
    timeout: 30000,
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; VroomyBot/1.0)'
    }
  });
  response.data.pipe(writer);
  return new Promise((resolve, reject) => {
    writer.on('finish', resolve);
    writer.on('error', reject);
  });
}

// Edge TTS Synthesis using system python3 edge-tts
async function synthesizeTTS(text, voice, outputPath) {
  return new Promise((resolve, reject) => {
    // Sanitize text for shell safety
    const safeText = text.replace(/"/g, '\\"').replace(/`/g, '\\`').replace(/\$/g, '\\$');
    const cmd = `python3 -m edge_tts --voice "${voice}" --text "${safeText}" --write-media "${outputPath}"`;
    exec(cmd, { timeout: 30000 }, (error, stdout, stderr) => {
      if (error) {
        console.error('Edge TTS error:', stderr);
        return reject(new Error('TTS synthesis failed: ' + stderr));
      }
      resolve();
    });
  });
}

// TTS Endpoint (standalone - for n8n to get audio URL)
app.post('/tts', async (req, res) => {
  const { text, voice = 'hi-IN-SwaraNeural', contentId = 'tts-' + Date.now() } = req.body;
  if (!text) return res.status(400).json({ error: 'text is required' });

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vroomy-tts-'));
  const outputPath = path.join(workDir, `${contentId}_voice.mp3`);

  try {
    await synthesizeTTS(text, voice, outputPath);
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Disposition', `attachment; filename="${contentId}_voice.mp3"`);
    const readStream = fs.createReadStream(outputPath);
    readStream.pipe(res);
    readStream.on('close', () => {
      fs.rmSync(workDir, { recursive: true, force: true });
    });
  } catch (err) {
    fs.rmSync(workDir, { recursive: true, force: true });
    res.status(500).json({ error: err.message });
  }
});

// Render Endpoint — Full Pipeline: Download scenes + TTS synthesis + FFmpeg stitch
app.post('/render', async (req, res) => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vroomy-render-'));
  try {
    const {
      contentId = 'VROOMY-' + Date.now(),
      scenes = [],
      voiceoverText,
      voiceoverUrl,
      voiceoverVoice = 'hi-IN-SwaraNeural',
      subtitlesAss,
      onScreenText = []
    } = req.body;

    if (!scenes || scenes.length === 0) {
      return res.status(400).json({ error: 'No scenes provided' });
    }

    console.log(`[${contentId}] Starting full render job with ${scenes.length} scenes...`);

    // 1. Download scene videos/images
    const scenePaths = [];
    for (let i = 0; i < scenes.length; i++) {
      const scene = scenes[i];
      const url = scene.videoUrl || scene.imageUrl;
      if (!url) {
        console.warn(`[${contentId}] Scene ${i} has no URL, skipping`);
        continue;
      }
      const ext = url.includes('.mp4') ? 'mp4' : 'jpg';
      const sceneFile = path.join(workDir, `scene_${i}.${ext}`);
      console.log(`[${contentId}] Downloading scene ${i + 1}/${scenes.length}: ${url}`);
      await downloadFile(url, sceneFile);

      // If image, convert to 5-second video using FFmpeg
      if (ext !== 'mp4') {
        const videoFile = path.join(workDir, `scene_${i}.mp4`);
        await new Promise((resolve, reject) => {
          const duration = scene.duration || 5;
          // Build text overlay if onScreenText is provided for this scene
          const sceneText = (onScreenText[i] || '').replace(/'/g, "\\'");
          let filterStr = `[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1`;
          if (sceneText) {
            filterStr += `,drawtext=text='${sceneText}':fontcolor=white:fontsize=48:x=(w-text_w)/2:y=h-100:box=1:boxcolor=black@0.6:boxborderw=10`;
          }
          filterStr += `[v]`;
          const cmd = `ffmpeg -y -loop 1 -i "${sceneFile}" -t ${duration} -filter_complex "${filterStr}" -map "[v]" -c:v libx264 -preset fast -crf 22 "${videoFile}"`;
          exec(cmd, (err, stdout, stderr) => {
            if (err) return reject(new Error('Image-to-video failed: ' + stderr));
            resolve();
          });
        });
        scenePaths.push(path.join(workDir, `scene_${i}.mp4`));
      } else {
        scenePaths.push(sceneFile);
      }
    }

    // 2. Get voiceover audio
    let voicePath = null;
    if (voiceoverText) {
      voicePath = path.join(workDir, 'voiceover.mp3');
      console.log(`[${contentId}] Synthesizing voiceover with Edge TTS (${voiceoverVoice})...`);
      await synthesizeTTS(voiceoverText, voiceoverVoice, voicePath);
      console.log(`[${contentId}] Voiceover synthesis complete`);
    } else if (voiceoverUrl) {
      voicePath = path.join(workDir, 'voiceover.mp3');
      console.log(`[${contentId}] Downloading voiceover from URL...`);
      await downloadFile(voiceoverUrl, voicePath);
    }

    // 3. Write concat file list
    const concatTxt = path.join(workDir, 'concat.txt');
    const concatContent = scenePaths.map(p => `file '${p.replace(/\\/g, '/')}'`).join('\n');
    fs.writeFileSync(concatTxt, concatContent);

    // 4. Output path
    const outputPath = path.join(workDir, 'output_final.mp4');

    // 5. Build FFmpeg stitch command
    let ffmpegCmd = `ffmpeg -y -f concat -safe 0 -i "${concatTxt}"`;

    if (voicePath) {
      ffmpegCmd += ` -i "${voicePath}"`;
    }

    let filterComplex = '[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1[v0]';

    if (subtitlesAss) {
      const assPath = path.join(workDir, 'subtitles.ass');
      fs.writeFileSync(assPath, subtitlesAss);
      filterComplex += `;[v0]subtitles='${assPath.replace(/\\/g, '/')}':force_style='Fontname=DejaVu Sans,Fontsize=18,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=2,Alignment=2'[v1]`;
      ffmpegCmd += ` -filter_complex "${filterComplex}" -map "[v1]"`;
    } else {
      ffmpegCmd += ` -filter_complex "${filterComplex}" -map "[v0]"`;
    }

    if (voicePath) {
      ffmpegCmd += ` -map 1:a -c:a aac -b:a 192k -shortest`;
    }

    ffmpegCmd += ` -c:v libx264 -preset fast -crf 22 "${outputPath}"`;

    console.log(`[${contentId}] Running FFmpeg stitch command...`);

    await new Promise((resolve, reject) => {
      exec(ffmpegCmd, { timeout: 120000 }, (error, stdout, stderr) => {
        if (error) {
          console.error(`FFmpeg error:`, stderr);
          return reject(new Error('FFmpeg render failed: ' + stderr));
        }
        resolve();
      });
    });

    const size = fs.statSync(outputPath).size;
    console.log(`[${contentId}] ✅ Render complete. Output size: ${size} bytes`);

    // 6. Stream back final video
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', `attachment; filename="${contentId}_final.mp4"`);
    res.setHeader('X-Content-Size', size);

    const readStream = fs.createReadStream(outputPath);
    readStream.pipe(res);
    readStream.on('close', () => {
      fs.rmSync(workDir, { recursive: true, force: true });
    });

  } catch (err) {
    console.error(`Render failed:`, err);
    fs.rmSync(workDir, { recursive: true, force: true });
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Vroomy FFmpeg Microservice v2.0 running on port ${PORT}`);
});
