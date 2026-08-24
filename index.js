const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { exec } = require('child_process');
const axios = require('axios');

const app = express();
app.use(cors());
app.use(express.json({ limit: '100mb' }));

const PORT = process.env.PORT || 3000;

// Health check
app.get('/', (req, res) => {
  res.json({ status: 'ok', service: 'Vroomy FFmpeg Microservice v1.0' });
});

// Helper to download file
async function downloadFile(url, destPath) {
  const writer = fs.createWriteStream(destPath);
  const response = await axios({
    url,
    method: 'GET',
    responseType: 'stream'
  });
  response.data.pipe(writer);
  return new Promise((resolve, reject) => {
    writer.on('finish', resolve);
    writer.on('error', reject);
  });
}

// Render Endpoint
app.post('/render', async (req, res) => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vroomy-render-'));
  try {
    const { contentId, scenes = [], voiceoverUrl, subtitlesAss, logoUrl } = req.body;

    if (!scenes || scenes.length === 0) {
      return res.status(400).json({ error: 'No scenes provided' });
    }

    console.log(`[${contentId}] Starting rendering job with ${scenes.length} scenes...`);

    // 1. Download scene videos
    const scenePaths = [];
    for (let i = 0; i < scenes.length; i++) {
      const scene = scenes[i];
      const sceneFile = path.join(workDir, `scene_${i}.mp4`);
      console.log(`[${contentId}] Downloading scene ${i + 1}/${scenes.length}...`);
      await downloadFile(scene.videoUrl, sceneFile);
      scenePaths.push(sceneFile);
    }

    // 2. Download voiceover audio if provided
    let voicePath = null;
    if (voiceoverUrl) {
      voicePath = path.join(workDir, 'voiceover.mp3');
      console.log(`[${contentId}] Downloading voiceover audio...`);
      await downloadFile(voiceoverUrl, voicePath);
    }

    // 3. Write concat file list
    const concatTxt = path.join(workDir, 'concat.txt');
    const concatContent = scenePaths.map(p => `file '${p.replace(/\\/g, '/')}'`).join('\n');
    fs.writeFileSync(concatTxt, concatContent);

    // 4. Output path
    const outputPath = path.join(workDir, 'output_final.mp4');

    // Build FFmpeg command for 9:16 portrait scale (1080x1920)
    let ffmpegCmd = `ffmpeg -y -f concat -safe 0 -i "${concatTxt}"`;

    if (voicePath) {
      ffmpegCmd += ` -i "${voicePath}"`;
    }

    let filterComplex = '[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1[v0]';
    
    // Add subtitle filter if provided
    if (subtitlesAss) {
      const assPath = path.join(workDir, 'subtitles.ass');
      fs.writeFileSync(assPath, subtitlesAss);
      filterComplex += `;[v0]subtitles='${assPath.replace(/\\/g, '/')}':force_style='Fontname=DejaVu Sans,Fontsize=18,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=2,Alignment=2'[v0]`;
    }

    ffmpegCmd += ` -filter_complex "${filterComplex}" -map "[v0]"`;

    if (voicePath) {
      ffmpegCmd += ` -map 1:a -c:a aac -b:a 192k -shortest`;
    } else {
      ffmpegCmd += ` -c:a copy`;
    }

    ffmpegCmd += ` -c:v libx264 -preset fast -crf 22 "${outputPath}"`;

    console.log(`[${contentId}] Running FFmpeg command...`);
    
    await new Promise((resolve, reject) => {
      exec(ffmpegCmd, (error, stdout, stderr) => {
        if (error) {
          console.error(`FFmpeg error:`, stderr);
          return reject(error);
        }
        resolve();
      });
    });

    console.log(`[${contentId}] Render complete. Output size: ${fs.statSync(outputPath).size} bytes`);

    // Stream back final video
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', `attachment; filename="${contentId}_final.mp4"`);
    
    const readStream = fs.createReadStream(outputPath);
    readStream.pipe(res);
    readStream.on('close', () => {
      // Cleanup temp work dir
      fs.rmSync(workDir, { recursive: true, force: true });
    });

  } catch (err) {
    console.error(`Render failed:`, err);
    fs.rmSync(workDir, { recursive: true, force: true });
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Vroomy FFmpeg Microservice running on port ${PORT}`);
});
