const axios = require("axios");
const crypto = require("crypto");
const instagram = require("../lib/instagram");

const SCRAPERS = [
  { name: "Instagram Direct", run: instagram.direct },
  { name: "InDown", run: instagram.indown },
  { name: "SnapSave", run: instagram.snapsave },
  { name: "SnapInsta", run: instagram.snapinsta },
];

const audioCache = new Map();
const thumbnailCache = new Map();

function getInstagramLink(text) {
  const match = text.match(
    /https?:\/\/(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\/[^\s<>]+/i
  );

  return match ? match[0].replace(/[),.!?]+$/, "") : null;
}

function getPayload(raw) {
  return raw?.result || raw?.data?.result || raw?.data || raw;
}

function normalizeType(type) {
  const value = String(type || "").toLowerCase();

  if (/photo|image|picture/.test(value)) return "photo";
  if (/audio|music|mp3|sound/.test(value)) return "audio";
  if (/video|mp4|reel/.test(value)) return "video";

  return "unknown";
}

function normalizeDownloads(raw) {
  const payload = getPayload(raw);
  const downloads = Array.isArray(payload?.downloads)
    ? payload.downloads
    : [];

  return downloads
    .map((item) => {
      if (typeof item === "string") {
        return {
          type: normalizeType(payload?.type),
          url: item.replace(/\\\//g, "/"),
        };
      }

      const rawUrl =
        item?.url ||
        item?.download ||
        item?.link ||
        item?.src;

      if (typeof rawUrl !== "string") return null;

      const url = rawUrl.replace(/\\\//g, "/");

      if (!/^https?:\/\//i.test(url)) return null;

      return {
        type: normalizeType(item.type || item.format || payload?.type),
        url,
      };
    })
    .filter(
      (item) =>
        item &&
        ["photo", "video", "audio"].includes(item.type)
    );
}

function makeCaption(raw, mediaType, count) {
  const payload = getPayload(raw);

  const author =
    payload?.author ||
    payload?.user ||
    payload?.owner ||
    {};

  const username =
    author?.username ||
    author?.name ||
    payload?.username ||
    payload?.owner_username ||
    "-";

  const description =
    payload?.title ||
    payload?.caption ||
    payload?.desc ||
    payload?.description ||
    "Instagram Media";

  return [
    "╭━〔 𝗜𝗡𝗦𝗧𝗔𝗚𝗥𝗔𝗠 〕━━",
    `┃ user: ${String(username).replace(/^@/, "")}`,
    `┃ desc: ${String(description).replace(/\s+/g, " ").trim()}`,
    `┃ media: ${count} ${mediaType === "photo" ? "foto" : "video"}`,
    "╰━━━━━━━━━━━━",
  ].join("\n").slice(0, 1024);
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
          callback_data: `ig_sound_${token}`,
        },
      ],
    ],
  };
}

function createThumbnailButton(thumbnailUrl) {
  if (!thumbnailUrl) return undefined;

  const token = crypto.randomBytes(8).toString("hex");
  thumbnailCache.set(token, thumbnailUrl);

  return {
    inline_keyboard: [
      [
        {
          text: "🖼️ Get Thumbnail",
          callback_data: `ig_thumb_${token}`,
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
    } catch (_) {}
  }
}

async function sendFromExtractor(ctx, scraper, raw) {
  const downloads = normalizeDownloads(raw);

  const photos = downloads.filter(
    (item) => item.type === "photo"
  );

  const videos = downloads.filter(
    (item) => item.type === "video"
  );

  const audios = downloads.filter(
    (item) => item.type === "audio"
  );

  // Jangan kirim URL audio sebagai media utama.
  const media = downloads.filter(
    (item) => item.type === "photo" || item.type === "video"
  );

  if (!media.length) {
    throw new Error("Tidak ditemukan media Instagram.");
  }

  const mediaType =
    photos.length > 0 && videos.length === 0
      ? "photo"
      : videos.length > 0 && photos.length === 0
        ? "video"
        : "mixed";

  const caption = makeCaption(
     raw,
        mediaType === "photo" ? "photo" : "video",
        media.length
    );


  const soundUrl = audios[0]?.url;
  const sentMessages = [];

  try {
    // Satu video: tombol Sound hanya muncul jika extractor
    // menyediakan URL audio terpisah.
    
if (media.length === 1 && media[0].type === "video") {
  const payload = getPayload(raw);

  const thumbnailUrl =
    payload?.thumbnail ||
    payload?.cover ||
    payload?.thumbnail_url ||
    payload?.thumbnailUrl;

  const options = {
    caption,
    supports_streaming: true,
  };

  const button = createThumbnailButton(
    thumbnailUrl?.replace(/\\\//g, "/")
  );

  if (button) {
    options.reply_markup = button;
  }

  const message = await ctx.replyWithVideo(
    media[0].url,
    options
  );

  sentMessages.push(message);
} else {
  // KODE PENGIRIMAN ALBUM LAMA TETAP DI SINI

      // Foto/carousel: album tanpa tombol Sound.
      // Campuran foto dan video juga dipertahankan dalam album.
      for (let i = 0; i < media.length; i += 10) {
        const batch = media.slice(i, i + 10);

        if (batch.length === 1) {
          const item = batch[0];
          const options = {};

          if (i === 0) options.caption = caption;

          const message =
            item.type === "photo"
              ? await ctx.replyWithPhoto(item.url, options)
              : await ctx.replyWithVideo(item.url, options);

          sentMessages.push(message);
          continue;
        }

        const mediaGroup = batch.map((item, index) => {
          const entry = {
            type: item.type,
            media: item.url,
          };

          if (i === 0 && index === 0) {
            entry.caption = caption;
          }

          return entry;
        });

        const messages = await ctx.replyWithMediaGroup(mediaGroup);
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

module.exports = (bot) => {
  // Tombol audio, jika URL audio terpisah tersedia.
  bot.action(/^ig_thumb_([a-f0-9]+)$/, async (ctx) => {
  const token = ctx.match[1];
  const thumbnailUrl = thumbnailCache.get(token);

  if (!thumbnailUrl) {
    return ctx.answerCbQuery(
      "Thumbnail kedaluwarsa. Kirim ulang link Instagram.",
      { show_alert: true }
    );
  }

  await ctx.answerCbQuery("Mengirim thumbnail...");

  try {
    await ctx.replyWithPhoto(thumbnailUrl, {
      caption: "🖼️ Instagram Reel Thumbnail",
    });
  } catch (error) {
    console.error("[Instagram] Thumbnail gagal:", error.message);
    await ctx.reply("❌ Thumbnail gagal dikirim.");
  }
});

  bot.on("text", async (ctx, next) => {
    const text = ctx.message.text || "";

    const isCommand =
      /^\/(?:instagram|ig)(?:@\w+)?(?:\s|$)/i.test(text);

    const originalUrl = getInstagramLink(text);

    if (isCommand && !originalUrl) {
      return ctx.reply(
        "❌ Link Instagram belum dimasukkan.\n\n" +
        "Gunakan:\n" +
        "/instagram https://www.instagram.com/p/SHORTCODE/"
      );
    }

    if (!originalUrl) return next();

    let statusMessage;

    try {
      statusMessage = await ctx.reply(
        "⏳ Memproses Instagram..."
      );

      let delivered = false;
      const errors = [];

      for (const scraper of SCRAPERS) {
        if (typeof scraper.run !== "function") continue;

        try {
          console.log(`[Instagram] Mencoba ${scraper.name}`);

          const raw = await scraper.run(originalUrl);

          if (!raw || raw.status === false || !getPayload(raw)) {
            throw new Error(
              raw?.message || "Extractor tidak menemukan media."
            );
          }

          const result = await sendFromExtractor(
            ctx,
            scraper,
            raw
          );

          console.log(
            `[Instagram] Berhasil: ${scraper.name}, ${result.count} media`
          );

          delivered = true;
          break;
        } catch (error) {
          console.error(
            `[Instagram] ${scraper.name} gagal:`,
            error.message
          );

          errors.push(`${scraper.name}: ${error.message}`);
        }
      }

      await ctx.telegram.deleteMessage(
        ctx.chat.id,
        statusMessage.message_id
      ).catch(() => {});

      if (!delivered) {
        console.error("[Instagram] Semua extractor gagal:", errors);

        await ctx.reply(
          "❌ Download Instagram gagal.\n" +
          "Pastikan postingan bersifat publik, lalu coba lagi."
        );
      }
    } catch (error) {
      console.error("[Instagram] Error:", error.message);

      if (statusMessage) {
        await ctx.telegram.deleteMessage(
          ctx.chat.id,
          statusMessage.message_id
        ).catch(() => {});
      }

      await ctx.reply(
        "❌ Terjadi kesalahan saat memproses Instagram."
      );
    }
  });
};
