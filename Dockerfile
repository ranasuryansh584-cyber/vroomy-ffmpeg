FROM node:20-slim

# Install FFmpeg, Python3, pip, font tools, and edge-tts
RUN apt-get update && apt-get install -y \
    ffmpeg \
    fonts-freefont-ttf \
    fontconfig \
    curl \
    python3 \
    python3-pip \
    python3-venv \
    && rm -rf /var/lib/apt/lists/*

# Install edge-tts Python package globally
RUN pip3 install edge-tts --break-system-packages

WORKDIR /app

COPY package*.json ./
RUN npm install --production

COPY . .

EXPOSE 3000

CMD ["npm", "start"]
