
const axios = require("axios");
const crypto = require("crypto");
const tiktok = require("../lib/tiktok");

const SCRAPERS = [
  { name: "TikTokio", run: tiktok.tiktokio },
  { name: "SSSTik", run: tiktok.ssstik },
  { name: "TikDownloader", run: tiktok.tikdownloader },
  { name: "SnapTik", run: tiktok.snaptik },
  { name: "SaveTik", run: tiktok.savetik },
];

// Token tombol -> URL audio
const audioCache = new Map();

function getTikTokLink(text) {
  const match = text.match(
    /https?:\/\/(?:www\.|m\.|vm\.|vt\.)?tiktok\.com\/[^\s<>]+/i
  );

  return match ? match[0].replace(/[),.!?]+$/, "") : null;
}

async function resolveTikTokUrl(url) {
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
    console.log("[TikTok] Resolve URL gagal:", error.message);
    return url;
  }
}

function getPayload(raw) {
  if (!raw) return null;
  return raw.result || raw.data?.result || raw.data || raw;
}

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

  const resultType = normalizeType(payload.type || raw.type);

  return downloads
    .map((item) => {
      if (typeof item === "string") {
        return {
          type: forcePhoto ? "photo" : resultType,
          url: item,
        };
      }

      const url =
        item?.url ||
        item?.download ||
        item?.link ||
        item?.src;

      if (!url || !/^https?:\/\//i.test(url)) return null;

      const itemType = normalizeType(
        item.type || item.format || item.quality || resultType
      );

      if (forcePhoto) {
        if (itemType === "video" || itemType === "audio") return null;
        return { type: "photo", url };
      }

      return {
        type: itemType === "unknown" ? resultType : itemType,
        url,
      };
    })
    .filter(Boolean);
}

function getMetadata(raw) {
  const payload = getPayload(raw) || {};

  const userObject =
    payload.author ||
    payload.user ||
    payload.creator ||
    {};

  const username =
    (typeof userObject === "string" ? userObject : null) ||
    userObject.username ||
    userObject.unique_id ||
    userObject.uniqueId ||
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
    desc: String(desc),
  };
}


function makeCaption(raw, scraperName, mediaType, count) {
  const { username, userId, desc } = getMetadata(raw);

  const lines = [
    "╭━〔 𝗧𝗜𝗞𝗧𝗢𝗞 𝗧𝗢𝗢𝗟𝗦 〕━━",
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


function createSoundButton(soundUrl) {
  if (!soundUrl) return undefined;

  const token = crypto.randomBytes(8).toString("hex");
  audioCache.set(token, soundUrl);

  return {
    inline_keyboard: [
      [
        {
          text: "🔊 Sound",
          callback_data: `tt_sound_${token}`,
        },
      ],
    ],
  };
}

async function deleteMessages(ctx, messages) {
  for (const message of messages) {
    try {
      await ctx.telegram.deleteMessage(
        ctx.chat.id,
        message.message_id
      );
    } catch {
      // Pesan mungkin sudah tidak tersedia.
    }
  }
}



async function sendFromExtractor(ctx, scraper, raw, forcePhoto) {
  const allDownloads = normalizeDownloads(raw, false);
  const downloads = normalizeDownloads(raw, forcePhoto);

  const sound = allDownloads.find(
    (item) => item.type === "audio"
  );

  const soundUrl = sound?.url;

  const photos = downloads.filter(
    (item) => item.type === "photo"
  );

  const videos = downloads.filter(
    (item) => item.type === "video"
  );

  let mediaType;
  let media;

  if (forcePhoto || photos.length > 0) {
    if (photos.length === 0) {
      throw new Error("Tidak ada URL foto yang bisa dikirim.");
    }

    mediaType = "photo";
    media = photos;
  } else if (videos.length > 0) {
    mediaType = "video";
    media = videos;
  } else {
    throw new Error("Tidak ditemukan media foto atau video.");
  }

  const caption = makeCaption(
    raw,
    scraper.name,
    mediaType,
    media.length
  );

  const sentMessages = [];

  try {
    if (mediaType === "photo") {
      // Album foto tanpa tombol Sound.
      for (let i = 0; i < media.length; i += 10) {
        const batch = media.slice(i, i + 10);

        if (batch.length === 1) {
          const options = {};

          if (i === 0) {
            options.caption = caption;
          }

          const message = await ctx.replyWithPhoto(
            batch[0].url,
            options
          );

          sentMessages.push(message);
          continue;
        }

        const mediaGroup = batch.map((item, index) => {
          const photo = {
            type: "photo",
            media: item.url,
          };

          if (i === 0 && index === 0) {
            photo.caption = caption;
          }

          return photo;
        });

        const messages = await ctx.replyWithMediaGroup(
          mediaGroup
        );

        sentMessages.push(...messages);
      }
    } else {
      // Video tetap menggunakan tombol Sound jika tersedia.
      const options = {
        caption,
        supports_streaming: true,
      };

      if (soundUrl) {
        options.reply_markup = createSoundButton(soundUrl);
      }

      const message = await ctx.replyWithVideo(
        media[0].url,
        options
      );

      sentMessages.push(message);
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


module.exports = (bot) => {
  // Tombol Sound
  bot.action(/^tt_sound_([a-f0-9]+)$/, async (ctx) => {
    const token = ctx.match[1];
    const audioUrl = audioCache.get(token);

    if (!audioUrl) {
      await ctx.answerCbQuery(
        "Link sound sudah kedaluwarsa. Kirim ulang link TikTok.",
        { show_alert: true }
      );
      return;
    }

    await ctx.answerCbQuery("Mengirim audio...");

    try {
      await ctx.replyWithAudio(audioUrl, {
        title: "TikTok Sound",
        performer: "TikTok",
      });
    } catch (error) {
      console.error("[TikTok] Kirim sound gagal:", error.message);

      await ctx.reply(
        "❌ Sound gagal dikirim. Coba tekan tombol lagi nanti."
      );
    }
  });

  
bot.on("text", async (ctx, next) => {
  const messageText = ctx.message.text || "";

  const isTikTokCommand =
    /^\/(?:tiktok|tt)(?:@\w+)?(?:\s|$)/i.test(messageText);

  const originalUrl = getTikTokLink(messageText);

  if (isTikTokCommand && !originalUrl) {
    return ctx.reply(
      "❌ Link TikTok belum dimasukkan.\n\n" +
      "Gunakan:\n" +
      "/tiktok https://www.tiktok.com/@user/video/123456"
    );
  }

  if (!originalUrl) return next();

  // LANJUTKAN KODE LAMA DI BAWAH SINI.


    let statusMessage;

    try {
      statusMessage = await ctx.reply(
        "⏳ Memproses TikTok..."
      );

      const finalUrl = await resolveTikTokUrl(originalUrl);
      const forcePhoto = /\/photo\/\d+/i.test(finalUrl);

      console.log("[TikTok] Original:", originalUrl);
      console.log("[TikTok] Final:", finalUrl);
      console.log("[TikTok] Force photo:", forcePhoto);

      let delivered = false;
      const errors = [];

      for (const scraper of SCRAPERS) {
        if (typeof scraper.run !== "function") continue;

        try {

          console.log(`[TikTok] Mencoba ${scraper.name}`);

          const raw = await scraper.run(finalUrl);

          if (!raw || raw.status === false || !getPayload(raw)) {
            throw new Error("Extractor tidak menemukan media.");
          }

          // Pengiriman juga berada di dalam loop fallback.
          // Jika Telegram menolak URL media, extractor berikutnya dicoba.
          const result = await sendFromExtractor(
            ctx,
            scraper,
            raw,
            forcePhoto
          );

          console.log(
            `[TikTok] Berhasil: ${scraper.name}, ${result.mediaType}, ${result.count} media`
          );

          delivered = true;
          break;
        } catch (error) {
          const reason = error?.message || String(error);
          console.error(`[TikTok] ${scraper.name} gagal:`, reason);
          errors.push(`${scraper.name}: ${reason}`);
        }
      }

      await ctx.telegram.deleteMessage(
        ctx.chat.id,
        statusMessage.message_id
      ).catch(() => {});

      if (!delivered) {
        console.error("[TikTok] Semua extractor gagal:", errors);

        await ctx.reply(
          "❌ Download TikTok gagal setelah mencoba semua extractor.\n" +
          "Pastikan postingan publik, lalu coba lagi."
        );
      }
    } catch (error) {
      console.error("[TikTok] Error:", error.message);

      if (statusMessage) {
        await ctx.telegram.deleteMessage(
          ctx.chat.id,
          statusMessage.message_id
        ).catch(() => {});
      }

      await ctx.reply("❌ Terjadi kesalahan saat memproses TikTok.");
    }
  });
};
