
const crypto = require("crypto");

const sessions = new Map();
const MAX_MESSAGE_LENGTH = 500;

function parseTarget(input) {
  const value = input.trim().replace(/^@/, "");
  let username = value;

  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);

      if (!["ngl.link", "www.ngl.link"].includes(url.hostname)) {
        return null;
      }

      username = url.pathname.split("/").filter(Boolean)[0] || "";
    } catch {
      return null;
    }
  }

  if (!/^[a-zA-Z0-9._-]{1,40}$/.test(username)) {
    return null;
  }

  return username;
}

module.exports = (bot) => {
  bot.command("ngl", async (ctx) => {
    const input = ctx.message.text.trim().split(/\s+/)[1];

    if (!input) {
      return ctx.reply(
        "Gunakan:\n/ngl @username\n/ngl https://ngl.link/username"
      );
    }

    const username = parseTarget(input);

    if (!username) {
      return ctx.reply("❌ Username atau link NGL tidak valid.");
    }

    sessions.set(`${ctx.chat.id}:${ctx.from.id}`, {
      username,
      step: "message",
    });

    return ctx.reply(
      `🎯 Target: @${username}\n\nMasukkan Pesan NGL:`
    );
  });

  bot.on("text", async (ctx, next) => {
    const key = `${ctx.chat.id}:${ctx.from.id}`;
    const session = sessions.get(key);

    if (!session || ctx.message.text.startsWith("/")) {
      return next();
    }

    if (session.step !== "message") {
      return next();
    }

    const message = ctx.message.text.trim();

    if (!message || message.length > MAX_MESSAGE_LENGTH) {
      return ctx.reply(
        `Pesan harus 1–${MAX_MESSAGE_LENGTH} karakter. Coba lagi.`
      );
    }

    session.message = message;
    session.step = "confirm";

    return ctx.reply(
      `Konfirmasi pengiriman:\n\n` +
      `Target: @${session.username}\n` +
      `Pesan: ${message}\n\n` +
      `Gunakan /nglcancel untuk membatalkan.\n` +
      `Balas /nglconfirm untuk melanjutkan.`
    );
  });

  bot.command("nglcancel", async (ctx) => {
    sessions.delete(`${ctx.chat.id}:${ctx.from.id}`);
    return ctx.reply("❎ Permintaan dibatalkan.");
  });

  bot.command("nglconfirm", async (ctx) => {
    const key = `${ctx.chat.id}:${ctx.from.id}`;
    const session = sessions.get(key);

    if (!session || session.step !== "confirm") {
      return ctx.reply("Tidak ada pesan NGL yang menunggu konfirmasi.");
    }

    sessions.delete(key);

    return ctx.reply(
      `Target: @${session.username}\n\n` +
      `Pesan sudah dikonfirmasi, tetapi belum dikirim.\n` +
      `Endpoint internal NGL perlu diverifikasi agar hasil pengiriman bisa dipastikan.`
    );
  });
};
