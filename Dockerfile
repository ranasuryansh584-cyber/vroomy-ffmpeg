FROM node:20-slim

# Install FFmpeg and font tools
RUN apt-get update && apt-get install -y \
    ffmpeg \
    fonts-freefont-ttf \
    fontconfig \
    curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm install --production

COPY . .

EXPOSE 3000

CMD ["npm", "start"]
