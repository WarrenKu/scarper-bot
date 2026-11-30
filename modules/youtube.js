
const axios = require("axios");
const crypto = require("crypto");
const youtube = require("../lib/youtube");

const SCRAPERS = [
  { name: "YTMP3", run: youtube.ytmp3 },
  { name: "YTMP3GG", run: youtube.ytmp3gg },
];

const audioCache = new Map();
const thumbnailCache = new Map();

// ========================================
// URL DETECTOR
// ========================================

function getYouTubeLink(text) {
  const match = text.match(
    /https?:\/\/(?:(?:www|m|music)\.)?youtube\.com\/[^\s<>]+|https?:\/\/youtu\.be\/[^\s<>]+/i
  );

  return match
    ? match[0].replace(/[),.!?]+$/, "")
    : null;
}

// ========================================
// RESOLVE URL
// ========================================


function resolveYouTubeUrl(input) {
  try {
    const parsed = new URL(input.trim());
    let videoId = null;

    if (parsed.hostname === "youtu.be") {
      videoId = parsed.pathname
        .split("/")
        .filter(Boolean)[0];
    } else if (
      parsed.hostname === "youtube.com" ||
      parsed.hostname.endsWith(".youtube.com")
    ) {
      videoId =
        parsed.searchParams.get("v") ||
        parsed.pathname.match(
          /^\/(?:shorts|embed|live)\/([^/?]+)/
        )?.[1];
    }

    if (!videoId) {
      throw new Error("ID video tidak ditemukan");
    }

    return `https://www.youtube.com/watch?v=${videoId}`;
  } catch (error) {
    throw new Error(
      `Link YouTube tidak valid: ${error.message}`
    );
  }
}


// ========================================
// PAYLOAD
// ========================================

function getPayload(raw) {
  if (!raw) return null;

  return (
    raw.result ||
    raw.data?.result ||
    raw.data ||
    raw
  );
}

// ========================================
// MEDIA NORMALIZER
// ========================================

function normalizeType(type) {
  const value = String(type || "").toLowerCase();

  if (/audio|music|mp3|sound/.test(value)) {
    return "audio";
  }

  if (/video|mp4|webm|hd|normal/.test(value)) {
    return "video";
  }

  return "unknown";
}

function normalizeDownloads(raw) {
  const payload = getPayload(raw);

  if (!payload || raw?.status === false) {
    return [];
  }

  const downloads = Array.isArray(payload.downloads)
    ? payload.downloads
    : Array.isArray(raw.downloads)
      ? raw.downloads
      : [];

  const resultType = normalizeType(
    payload.type || raw.type
  );

  return downloads
    .map((item) => {
      if (typeof item === "string") {
        const url = item.replace(/\\/g, "/");

        if (!/^https?:\/\//i.test(url)) {
          return null;
        }

        if (
          !["video", "audio"].includes(resultType)
        ) {
          return null;
        }

        return {
          type: resultType,
          url,
        };
      }

      const rawUrl =
        item?.url ||
        item?.download ||
        item?.link ||
        item?.src;

      if (
        typeof rawUrl !== "string" ||
        !/^https?:\/\//i.test(rawUrl)
      ) {
        return null;
      }

      const url = rawUrl.replace(/\\/g, "/");

      const itemType = normalizeType(
        item.type ||
        item.format ||
        item.quality ||
        resultType
      );

      const type =
        itemType === "unknown"
          ? resultType
          : itemType;

      if (!["video", "audio"].includes(type)) {
        return null;
      }

      return { type, url };
    })
    .filter(Boolean);
}

// ========================================
// METADATA
// ========================================

function getMetadata(raw) {
  const payload = getPayload(raw) || {};

  const author =
    payload.author ||
    payload.channel ||
    payload.uploader ||
    {};

  const username =
    typeof author === "string"
      ? author
      : author.name ||
        author.username ||
        author.title ||
        payload.author_name ||
        payload.channelName ||
        "-";

  const title =
    payload.title ||
    payload.name ||
    payload.description ||
    "YouTube Media";

  const thumbnail =
    payload.thumbnail ||
    payload.thumbnail_url ||
    payload.thumbnailUrl ||
    payload.cover ||
    null;

  return {
    username: String(username),
    title: String(title).replace(/\s+/g, " ").trim(),
    thumbnail,
  };
}

// ========================================
// CAPTION
// ========================================

function makeCaption(raw, mediaType) {
  const { username, title } = getMetadata(raw);


  return [
    "╭━〔 𝗬𝗢𝗨𝗧𝗨𝗕𝗘 〕━━",
    `┃ title: ${title}`,
    `┃ channel: ${username}`,
    `┃ media: ${mediaType === "audio" ? "audio" : "video"}`,
    "╰━━━━━━━━━━━━",
  ].join("\n").slice(0, 1024);
}

// ========================================
// BUTTONS
// ========================================

function createThumbnailButton(url) {
  if (
    typeof url !== "string" ||
    !/^https?:\/\//i.test(url)
  ) {
    return undefined;
  }

  const token = crypto.randomBytes(8).toString("hex");

  thumbnailCache.set(token, url);

  if (thumbnailCache.size > 500) {
    thumbnailCache.delete(
      thumbnailCache.keys().next().value
    );
  }

  return {
    inline_keyboard: [
      [
        {
          text: "🖼️ Get Thumbnail",
          callback_data: `yt_thumb_${token}`,
        },
      ],
    ],
  };
}

function createAudioButton(url) {
  if (
    typeof url !== "string" ||
    !/^https?:\/\//i.test(url)
  ) {
    return undefined;
  }

  const token = crypto.randomBytes(8).toString("hex");

  audioCache.set(token, url);

  if (audioCache.size > 500) {
    audioCache.delete(
      audioCache.keys().next().value
    );
  }

  return {
    inline_keyboard: [
      [
        {
          text: "🔊 Get Audio",
          callback_data: `yt_audio_${token}`,
        },
      ],
    ],
  };
}

// ========================================
// DELETE PARTIAL MESSAGES
// ========================================

async function deleteMessages(ctx, messages) {
  for (const message of messages) {
    try {
      await ctx.telegram.deleteMessage(
        ctx.chat.id,
        message.message_id
      );
    } catch (_) {}
  }
}

// ========================================
// SEND MEDIA
// ========================================


async function downloadToTemp(url, ext = ".mp4") {
  const filePath = path.join(
    os.tmpdir(),
    `yt-${Date.now()}-${crypto.randomBytes(4).toString("hex")}${ext}`
  );

  try {
    const response = await axios.get(url, {
      responseType: "stream",
      timeout: 120000,
      maxRedirects: 10,
    });

    await pipeline(
      response.data,
      fs.createWriteStream(filePath)
    );

    return filePath;
  } catch (error) {
    try {
      fs.unlinkSync(filePath);
    } catch {}

    throw new Error(
      `Gagal mengambil file media: ${error.message}`
    );
  }
}


// ========================================
// TELEGRAM HANDLERS
// ========================================

module.exports = (bot) => {
  // Tombol thumbnail
  bot.action(/^yt_thumb_([a-f0-9]+)$/, async (ctx) => {
    const url = thumbnailCache.get(ctx.match[1]);

    if (!url) {
      return ctx.answerCbQuery(
        "Thumbnail kedaluwarsa. Kirim ulang link YouTube.",
        { show_alert: true }
      );
    }

    await ctx.answerCbQuery("Mengirim thumbnail...");

    try {
      await ctx.replyWithPhoto(url, {
        caption: "🖼️ YouTube Thumbnail",
      });
    } catch (error) {
      console.error(
        "[YouTube] Thumbnail gagal:",
        error.message
      );

      await ctx.reply("❌ Thumbnail gagal dikirim.");
    }
  });

  // Tombol audio
  bot.action(/^yt_audio_([a-f0-9]+)$/, async (ctx) => {
    const url = audioCache.get(ctx.match[1]);

    if (!url) {
      return ctx.answerCbQuery(
        "Link audio kedaluwarsa. Kirim ulang link YouTube.",
        { show_alert: true }
      );
    }

    await ctx.answerCbQuery("Mengirim audio...");

    try {
      await ctx.replyWithAudio(url, {
        title: "YouTube Audio",
        performer: "YouTube",
      });
    } catch (error) {
      console.error(
        "[YouTube] Audio gagal:",
        error.message
      );

      await ctx.reply("❌ Audio gagal dikirim.");
    }
  });

  // Link otomatis dan command
  bot.on("text", async (ctx, next) => {
    const text = ctx.message.text || "";

    const isCommand =
      /^\/(?:youtube|yt)(?:@\w+)?(?:\s|$)/i.test(text);

    const originalUrl = getYouTubeLink(text);

    if (isCommand && !originalUrl) {
      return ctx.reply(
        "❌ Link YouTube belum dimasukkan.\n\n" +
        "Gunakan:\n" +
        "/youtube https://www.youtube.com/watch?v=VIDEO_ID"
      );
    }

    if (!originalUrl) return next();

    let statusMessage;

    try {
      statusMessage = await ctx.reply(
        "⏳ Memproses YouTube..."
      );

      const finalUrl =
        await resolveYouTubeUrl(originalUrl);

      console.log("[YouTube] Original:", originalUrl);
      console.log("[YouTube] Final:", finalUrl);

      let delivered = false;
      const errors = [];

      for (const scraper of SCRAPERS) {
        if (typeof scraper.run !== "function") {
          continue;
        }

        try {
          console.log(
            `[YouTube] Mencoba ${scraper.name}`
          );

          const raw = await scraper.run(finalUrl);

          if (
            !raw ||
            raw.status === false ||
            !getPayload(raw)
          ) {
            throw new Error(
              raw?.message ||
              "Extractor tidak menemukan media."
            );
          }

          const result = await sendFromExtractor(
            ctx,
            scraper,
            raw
          );

          console.log(
            `[YouTube] Berhasil: ${scraper.name}, ` +
            `${result.mediaType}`
          );

          delivered = true;
          break;
        } catch (error) {
          const reason =
            error?.message || String(error);

          console.error(
            `[YouTube] ${scraper.name} gagal:`,
            reason
          );

          errors.push(
            `${scraper.name}: ${reason}`
          );
        }
      }

      await ctx.telegram.deleteMessage(
        ctx.chat.id,
        statusMessage.message_id
      ).catch(() => {});

      if (!delivered) {
        console.error(
          "[YouTube] Semua extractor gagal:",
          errors
        );

        await ctx.reply(
          "❌ Download YouTube gagal.\n" +
          "Coba lagi atau gunakan link video yang valid."
        );
      }
    } catch (error) {
      console.error(
        "[YouTube] Error:",
        error.message
      );

      if (statusMessage) {
        await ctx.telegram.deleteMessage(
          ctx.chat.id,
          statusMessage.message_id
        ).catch(() => {});
      }

      await ctx.reply(
        "❌ Terjadi kesalahan saat memproses YouTube."
      );
    }
  });
};
