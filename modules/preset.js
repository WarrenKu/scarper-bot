
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const COMMENT_API_KEY = process.env.FETCHLAYER_API_KEY;

const URL_REGEX = /https?:\/\/[^\s<>"'`]+/gi;

function runYtDlp(args) {
  return new Promise((resolve, reject) => {
    const proc = spawn("yt-dlp", args, { windowsHide: true });
    let stdout = "";
    let stderr = "";

    proc.stdout.on("data", (data) => {
      stdout += data.toString();
    });

    proc.stderr.on("data", (data) => {
      stderr += data.toString();
    });

    proc.on("error", reject);

    proc.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(stderr || `yt-dlp exit code ${code}`));
        return;
      }

      resolve(stdout.trim());
    });
  });
}

function cleanUrl(value) {
  return value.replace(/[),.!?;}\]]+$/g, "");
}

function isAlightMotionLink(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();

    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return false;
    }

    // Link berbagi preset Alight Motion.
    if (
      host === "alightcreative.com" ||
      host.endsWith(".alightcreative.com")
    ) {
      return /^\/am\/share\/[^/]+/i.test(url.pathname);
    }

    // Short link resmi yang perlu diperiksa tujuan akhirnya.
    if (host === "alight.link" || host.endsWith(".alight.link")) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

function findLinks(text) {
  const matches = text.match(URL_REGEX) || [];

  return matches
    .map(cleanUrl)
    .filter(isAlightMotionLink);
}

function collectCommentTexts(data) {
  const output = [];
  const visited = new Set();

  function walk(value) {
    if (!value || typeof value !== "object" || visited.has(value)) {
      return;
    }

    visited.add(value);

    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }

    for (const [key, item] of Object.entries(value)) {
      const normalized = key.toLowerCase();

      if (
        typeof item === "string" &&
        [
          "text",
          "content",
          "comment_text",
          "commenttext",
          "description",
          "reply_text",
        ].includes(normalized)
      ) {
        output.push(item);
      }

      if (item && typeof item === "object") {
        walk(item);
      }
    }
  }

  walk(data);
  return output;
}

async function getComments(videoUrl) {
  if (!COMMENT_API_KEY) {
    throw new Error("FETCHLAYER_API_KEY belum disetel.");
  }

  const response = await fetch(
    "https://api.fetchlayer.dev/tiktok/comments",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${COMMENT_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        video: videoUrl,
        limit: -1,
        pages: -1,
        format: "json",
      }),
      signal: AbortSignal.timeout(120000),
    }
  );

  const body = await response.text();

  if (!response.ok) {
    throw new Error(
      `API komentar gagal (${response.status}): ${body.slice(0, 250)}`
    );
  }

  let data;

  try {
    data = JSON.parse(body);
  } catch {
    throw new Error("Respons API komentar bukan JSON yang valid.");
  }

  if (data.error) {
    throw new Error(
      typeof data.error === "string"
        ? data.error
        : JSON.stringify(data.error)
    );
  }

  return data;
}

function extractVideoId(url) {
  const match = url.match(/\/video\/(\d+)/);

  return match ? match[1] : null;
}

module.exports = (bot) => {
  bot.command("preset", async (ctx) => {
    const input = ctx.message.text
      .split(/\s+/)
      .slice(1)
      .join(" ")
      .trim();

    if (!input) {
      return ctx.reply(
        "Cara pakai:\n/preset https://www.tiktok.com/@user/video/123456789"
      );
    }

    let videoUrl;

    try {
      videoUrl = new URL(input);

      if (
        !["tiktok.com", "www.tiktok.com", "m.tiktok.com", "vm.tiktok.com", "vt.tiktok.com"]
          .includes(videoUrl.hostname.toLowerCase())
      ) {
        return ctx.reply("Kirim URL video TikTok yang valid, bro.");
      }

      videoUrl = videoUrl.href;
    } catch {
      return ctx.reply("URL tidak valid.");
    }

    const status = await ctx.reply(
      "🔎 Memproses video dan mencari link preset..."
    );

    const tempDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "am-preset-")
    );

    try {
      // Ambil metadata video.
      const rawInfo = await runYtDlp([
        "--no-warnings",
        "--no-playlist",
        "--skip-download",
        "--dump-single-json",
        videoUrl,
      ]);

      const info = JSON.parse(rawInfo);
      const canonicalUrl = info.webpage_url || videoUrl;

      // Unduh satu video saja.
      const videoPath = path.join(tempDir, "video.%(ext)s");

      await runYtDlp([
        "--no-warnings",
        "--no-playlist",
        "-f",
        "best[ext=mp4]/best",
        "--merge-output-format",
        "mp4",
        "-o",
        videoPath,
        canonicalUrl,
      ]);

      const files = await fs.readdir(tempDir);
      const actualVideo = files.find((name) =>
        /\.(mp4|webm|mkv|mov)$/i.test(name)
      );

      if (!actualVideo) {
        throw new Error("File video tidak ditemukan setelah diunduh.");
      }

      const fullVideoPath = path.join(tempDir, actualVideo);

      // Cari link di deskripsi video.
      const description = info.description || "";
      const results = [];
      const seen = new Set();

      function addLinks(text, source) {
        for (const link of findLinks(text || "")) {
          if (!seen.has(link)) {
            seen.add(link);
            results.push({ url: link, source });
          }
        }
      }

      addLinks(description, "Deskripsi video");

      // Ambil komentar publik melalui layanan API.
      let commentWarning = "";

      try {
        const commentData = await getComments(canonicalUrl);
        const commentTexts = collectCommentTexts(commentData);

        for (const comment of commentTexts) {
          addLinks(comment, "Komentar / balasan");
        }

        if (commentData.notes?.length) {
          commentWarning = commentData.notes.join("; ");
        }
      } catch (error) {
        commentWarning = error.message;
      }

      // Kirim satu video ke Telegram.
      await ctx.replyWithVideo(
        { source: fullVideoPath },
        {
          caption: `🎬 ${String(info.title || "Video TikTok").slice(0, 700)}`,
          supports_streaming: true,
        }
      );

      // Kirim daftar link secara terpisah agar tidak kepanjangan.
      if (results.length === 0) {
        await ctx.reply(
          "🔍 Tidak ditemukan link Alight Motion dengan format yang dikenali.\n\n" +
          (commentWarning
            ? `Info komentar: ${commentWarning.slice(0, 700)}`
            : "Deskripsi dan data komentar yang diterima tidak berisi link yang cocok.")
        );
      } else {
        const chunks = [];
        let message = `✨ LINK PRESET DITEMUKAN: ${results.length}\n\n`;

        for (let i = 0; i < results.length; i++) {
          const item = results[i];
          const line =
            `${i + 1}. ${item.source}\n${item.url}\n\n`;

          if (message.length + line.length > 3500) {
            chunks.push(message);
            message = "";
          }

          message += line;
        }

        if (message) chunks.push(message);

        for (const chunk of chunks) {
          await ctx.reply(chunk, {
            link_preview_options: { is_disabled: true },
          });
        }

        if (commentWarning) {
          await ctx.reply(
            `⚠️ Catatan pengambilan komentar:\n${commentWarning.slice(0, 800)}`
          );
        }
      }

      await ctx.telegram.deleteMessage(
        ctx.chat.id,
        status.message_id
      ).catch(() => {});
    } catch (error) {
      console.error("[AM PRESET]", error);

      await ctx.reply(
        `❌ Gagal memproses video.\n${String(error.message).slice(0, 900)}`
      );
    } finally {
      await fs.rm(tempDir, {
        recursive: true,
        force: true,
      }).catch(() => {});
    }
  });
};
