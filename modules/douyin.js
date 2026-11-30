
const axios = require("axios");
const crypto = require("crypto");
const douyin = require("../lib/douyin/direct");

const SCRAPERS = [
  { name: "Douyin Direct", run: douyin.direct },
];

const thumbnailCache = new Map();

// ========================================
// URL DETECTOR
// ========================================

function getDouyinLink(text) {
  const match = text.match(
    /https?:\/\/(?:www\.|v\.|m\.)?(?:douyin\.com|iesdouyin\.com)\/[^\s<>]+/i
  );

  return match
    ? match[0].replace(/[),.!?]+$/, "")
    : null;
}

// ========================================
// RESOLVE SHORT URL
// ========================================

async function resolveDouyinUrl(url) {
  try {
    const response = await axios.get(url, {
      maxRedirects: 10,
      timeout: 15000,
      responseType: "text",
      maxContentLength: 1024 * 1024,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36",
      },
    });

    return (
      response.request?.res?.responseUrl ||
      response.request?._redirectable?._currentUrl ||
      url
    );
  } catch (error) {
    console.log(
      "[Douyin] Resolve URL gagal:",
      error.message
    );

    return url;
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
// NORMALIZE MEDIA TYPE
// ========================================

function normalizeType(type) {
  const value = String(type || "").toLowerCase();

  if (/photo|image|picture/.test(value)) return "photo";
  if (/audio|music|mp3|sound/.test(value)) return "audio";
  if (/video|mp4|hd|normal/.test(value)) return "video";

  return "unknown";
}

function normalizeDownloads(raw, forcePhoto = false) {
  const payload = getPayload(raw);

  if (!payload || raw?.status === false) return [];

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

        if (!/^https?:\/\//i.test(url)) return null;

        const type = forcePhoto
          ? "photo"
          : resultType;

        if (
          !["photo", "video", "audio"].includes(type)
        ) {
          return null;
        }

        return { type, url };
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

      if (forcePhoto) {
        if (
          itemType === "video" ||
          itemType === "audio"
        ) {
          return null;
        }

        return { type: "photo", url };
      }

      const type =
        itemType === "unknown"
          ? resultType
          : itemType;

      if (
        !["photo", "video", "audio"].includes(type)
      ) {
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

  const userObject =
    payload.author ||
    payload.user ||
    payload.creator ||
    {};

  const username =
    (typeof userObject === "string"
      ? userObject
      : null) ||
    userObject.username ||
    userObject.unique_id ||
    userObject.uniqueId ||
    userObject.nickname ||
    payload.username ||
    payload.unique_id ||
    payload.uniqueId ||
    "-";

  const userId =
    userObject.id ||
    userObject.user_id ||
    userObject.userId ||
    payload.user_id ||
    payload.userId ||
    payload.author_id ||
    payload.authorId ||
    "-";

  const desc =
    payload.desc ||
    payload.description ||
    payload.title ||
    payload.caption ||
    "-";

  return {
    username: String(username).replace(/^@/, ""),
    userId: String(userId),
    desc: String(desc).replace(/\s+/g, " ").trim(),
  };
}

// ========================================
// CAPTION
// ========================================

function makeCaption(raw, scraperName, mediaType, count) {
  const { username, userId, desc } = getMetadata(raw);

  const lines = [
    "╭━〔 𝗗𝗢𝗨𝗬𝗜𝗡 𝗧𝗢𝗢𝗟𝗦 〕━━",
    `┃ user: ${username === "-" ? "-" : "@" + username}`,
    `┃ desc: ${desc}`,
    `┃ userID: ${userId}`,
  ];

  if (mediaType === "photo") {
    lines.push(`┃ media: ${count} foto`);
  }

  lines.push("╰━━━━━━━━━━━━");

  return lines.join("\n").slice(0, 1024);
}

// ========================================
// THUMBNAIL BUTTON
// ========================================

function createThumbnailButton(thumbnailUrl) {
  if (
    typeof thumbnailUrl !== "string" ||
    !/^https?:\/\//i.test(thumbnailUrl)
  ) {
    return undefined;
  }

  const token = crypto.randomBytes(8).toString("hex");

  thumbnailCache.set(token, thumbnailUrl);

  if (thumbnailCache.size > 500) {
    const oldestToken =
      thumbnailCache.keys().next().value;

    thumbnailCache.delete(oldestToken);
  }

  return {
    inline_keyboard: [
      [
        {
          text: "🖼️ Get Thumbnail",
          callback_data: `dy_thumb_${token}`,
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

async function sendFromExtractor(
  ctx,
  scraper,
  raw,
  forcePhoto
) {
  const allDownloads = normalizeDownloads(raw);
  const downloads = normalizeDownloads(raw, forcePhoto);

  const photos = downloads.filter(
    (item) => item.type === "photo"
  );

  const videos = downloads.filter(
    (item) => item.type === "video"
  );

  const mediaType = forcePhoto
    ? "photo"
    : photos.length > 0 && videos.length === 0
      ? "photo"
      : videos.length > 0 && photos.length === 0
        ? "video"
        : "mixed";

  let media;

  if (forcePhoto || mediaType === "photo") {
    media = photos;
  } else if (mediaType === "video") {
    media = videos;
  } else {
    // Jika extractor mengembalikan foto dan video
    // bersamaan, pertahankan urutan aslinya.
    media = downloads.filter(
      (item) =>
        item.type === "photo" ||
        item.type === "video"
    );
  }

  if (!media.length) {
    throw new Error(
      "Tidak ditemukan URL foto atau video yang valid."
    );
  }

  const caption = makeCaption(
    raw,
    scraper.name,
    mediaType,
    media.length
  );

  const payload = getPayload(raw) || {};

  const thumbnailUrl =
    payload.thumbnail ||
    payload.cover ||
    payload.thumbnail_url ||
    payload.thumbnailUrl ||
    payload.video?.thumbnail ||
    payload.video?.cover;

  const sentMessages = [];

  try {
    // Satu video: tampilkan tombol thumbnail.
    if (
      media.length === 1 &&
      media[0].type === "video"
    ) {
      const options = {
        caption,
        supports_streaming: true,
      };

      const button =
        createThumbnailButton(thumbnailUrl);

      if (button) {
        options.reply_markup = button;
      }

      const message = await ctx.replyWithVideo(
        media[0].url,
        options
      );

      sentMessages.push(message);
    } else {
      // Foto/carousel dan media campuran.
      for (let i = 0; i < media.length; i += 10) {
        const batch = media.slice(i, i + 10);

        if (batch.length === 1) {
          const item = batch[0];
          const options = {};

          if (i === 0) {
            options.caption = caption;
          }

          const message =
            item.type === "photo"
              ? await ctx.replyWithPhoto(
                  item.url,
                  options
                )
              : await ctx.replyWithVideo(
                  item.url,
                  {
                    ...options,
                    supports_streaming: true,
                  }
                );

          sentMessages.push(message);
          continue;
        }

        const mediaGroup = batch.map(
          (item, index) => {
            const entry = {
              type: item.type,
              media: item.url,
            };

            if (i === 0 && index === 0) {
              entry.caption = caption;
            }

            return entry;
          }
        );

        const messages =
          await ctx.replyWithMediaGroup(mediaGroup);

        sentMessages.push(...messages);
      }
    }

    return {
      success: true,
      mediaType,
      count: media.length,
    };
  } catch (error) {
    await deleteMessages(ctx, sentMessages);
    throw error;
  }
}

// ========================================
// TELEGRAM HANDLERS
// ========================================

module.exports = (bot) => {
  // Tombol Get Thumbnail.
  bot.action(/^dy_thumb_([a-f0-9]+)$/, async (ctx) => {
    const token = ctx.match[1];
    const thumbnailUrl = thumbnailCache.get(token);

    if (!thumbnailUrl) {
      return ctx.answerCbQuery(
        "Thumbnail kedaluwarsa. Kirim ulang link Douyin.",
        { show_alert: true }
      );
    }

    await ctx.answerCbQuery(
      "Mengirim thumbnail..."
    );

    try {
      await ctx.replyWithPhoto(thumbnailUrl, {
        caption: "🖼️ Douyin Thumbnail",
      });
    } catch (error) {
      console.error(
        "[Douyin] Thumbnail gagal:",
        error.message
      );

      await ctx.reply(
        "❌ Thumbnail gagal dikirim."
      );
    }
  });

  bot.on("text", async (ctx, next) => {
    const messageText = ctx.message.text || "";

    const isDouyinCommand =
      /^\/(?:douyin|dy)(?:@\w+)?(?:\s|$)/i.test(
        messageText
      );

    const originalUrl = getDouyinLink(messageText);

    if (isDouyinCommand && !originalUrl) {
      return ctx.reply(
        "❌ Link Douyin belum dimasukkan.\n\n" +
        "Gunakan:\n" +
        "/douyin https://www.douyin.com/video/123456"
      );
    }

    if (!originalUrl) return next();

    let statusMessage;

    try {
      statusMessage = await ctx.reply(
        "⏳ Memproses Douyin..."
      );

      const finalUrl =
        await resolveDouyinUrl(originalUrl);

      const forcePhoto =
        /\/(?:note|photo)\/\d+/i.test(finalUrl);

      console.log("[Douyin] Original:", originalUrl);
      console.log("[Douyin] Final:", finalUrl);
      console.log("[Douyin] Force photo:", forcePhoto);

      let delivered = false;
      const errors = [];

      for (const scraper of SCRAPERS) {
        if (typeof scraper.run !== "function") {
          continue;
        }

        try {
          console.log(
            `[Douyin] Mencoba ${scraper.name}`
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
            raw,
            forcePhoto
          );

          console.log(
            `[Douyin] Berhasil: ${scraper.name}, ` +
            `${result.mediaType}, ${result.count} media`
          );

          delivered = true;
          break;
        } catch (error) {
          const reason =
            error?.message || String(error);

          console.error(
            `[Douyin] ${scraper.name} gagal:`,
            reason
          );

          errors.push(
            `${scraper.name}: ${reason}`
          );
        }
      }

      await ctx.telegram
        .deleteMessage(
          ctx.chat.id,
          statusMessage.message_id
        )
        .catch(() => {});

      if (!delivered) {
        console.error(
          "[Douyin] Semua extractor gagal:",
          errors
        );

        await ctx.reply(
          "❌ Download Douyin gagal.\n" +
          "Pastikan postingan dapat diakses, lalu coba lagi."
        );
      }
    } catch (error) {
      console.error(
        "[Douyin] Error:",
        error.message
      );

      if (statusMessage) {
        await ctx.telegram
          .deleteMessage(
            ctx.chat.id,
            statusMessage.message_id
          )
          .catch(() => {});
      }

      await ctx.reply(
        "❌ Terjadi kesalahan saat memproses Douyin."
      );
    }
  });
};
