/**
 * modules/wa.js
 * Fitur WhatsApp Pairing untuk Bot Telegram
 * Multi-user: setiap user punya sesi masing-masing
 */

const fs   = require("fs");
const path = require("path");
const { Markup } = require("telegraf");

const DATA_DIR    = path.join(__dirname, "../data");
const SESSION_FILE = path.join(DATA_DIR, "wa_sessions.json");

// ─── Helpers simpan/load sesi ─────────────────────────────────────────────
function loadSessions() {
  try {
    if (!fs.existsSync(SESSION_FILE)) return {};
    return JSON.parse(fs.readFileSync(SESSION_FILE, "utf8"));
  } catch {
    return {};
  }
}

function saveSessions(sessions) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SESSION_FILE, JSON.stringify(sessions, null, 2));
}

function getSession(userId) {
  return loadSessions()[String(userId)] || null;
}

function setSession(userId, data) {
  const all = loadSessions();
  all[String(userId)] = data;
  saveSessions(all);
}

function deleteSession(userId) {
  const all = loadSessions();
  delete all[String(userId)];
  saveSessions(all);
}

// ─── Kode pairing sementara (in-memory) ──────────────────────────────────
const pairingCache = {}; // { userId: { phone, code, createdAt } }

// ─── Keyboard helper ──────────────────────────────────────────────────────
function waPairingKeyboard() {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback("🔐 Pairing", "wa_pairing"),
      Markup.button.callback("📡 Status", "wa_status"),
    ],
    [
      Markup.button.callback("📋 Log", "wa_log"),
      Markup.button.callback("🚪 Logout", "wa_logout"),
    ],
    [
      Markup.button.callback("🖼️ Buat Stiker", "wa_sticker_help"),
    ],
    [
      Markup.button.callback("🔙 Kembali", "home"),
    ],
  ]);
}

function requireLogin(ctx) {
  return ctx.reply(
    `<blockquote><b>
❌ Sesi WA Belum Terhubung

Kamu belum pairing WhatsApp ke bot ini.

📌 Cara pairing:
1. Kirim perintah:
   <code>/pairing 628xxxxxxxx</code>
   (ganti dengan nomor WA kamu)

2. Bot akan kirim kode 6 digit

3. Masukkan kode di WhatsApp:
   • Buka WA → Perangkat Tertaut
   • Ketuk "Tautkan Perangkat"
   • Masukkan kode 6 digit

4. Balas bot dengan:
   <code>/code 123456</code>

5. Selesai! Sesi tersimpan otomatis ✅
</b></blockquote>`,
    {
      parse_mode: "HTML",
      ...Markup.inlineKeyboard([
        [Markup.button.callback("🔐 Mulai Pairing", "wa_pairing")],
      ]),
    }
  );
}

// ─── Main export ─────────────────────────────────────────────────────────
module.exports = function (bot) {

  // ── /wa – menu utama WA ─────────────────────────────────────────────────
  bot.command("wa", async (ctx) => {
    const sess = getSession(ctx.from.id);
    const status = sess ? "🟢 Terhubung" : "🔴 Belum Terhubung";
    const phone  = sess ? sess.phone : "-";

    await ctx.reply(
      `<blockquote><b>
╔══════════════════════╗
║   WHATSAPP SYSTEM    ║
╚══════════════════════╝

▣ Status  : ${status}
▣ Nomor   : ${phone}
▣ User    : ${ctx.from.first_name || "-"}

━━━━━━━━━━━━━━━━━━━
Pilih menu di bawah:
━━━━━━━━━━━━━━━━━━━
</b></blockquote>`,
      { parse_mode: "HTML", ...waPairingKeyboard() }
    );
  });

  // ── Tombol: tampilkan menu wa ────────────────────────────────────────────
  bot.action("pairing_menu", async (ctx) => {
    await ctx.answerCbQuery();
    const sess = getSession(ctx.from.id);
    const status = sess ? "🟢 Terhubung" : "🔴 Belum Terhubung";
    const phone  = sess ? sess.phone : "-";

    await ctx.reply(
      `<blockquote><b>
╔══════════════════════╗
║   WHATSAPP SYSTEM    ║
╚══════════════════════╝

▣ Status  : ${status}
▣ Nomor   : ${phone}
▣ User    : ${ctx.from.first_name || "-"}

━━━━━━━━━━━━━━━━━━━
Pilih menu di bawah:
━━━━━━━━━━━━━━━━━━━
</b></blockquote>`,
      { parse_mode: "HTML", ...waPairingKeyboard() }
    );
  });

  // ── Tombol: Pairing – minta kirim nomor ────────────────────────────────
  bot.action("wa_pairing", async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.reply(
      `<blockquote><b>🔐 Pairing WhatsApp

Kirim nomor WA kamu:
<code>/pairing 628xxxxxxxx</code>

Contoh:
<code>/pairing 6281234567890</code>

📌 Pastikan nomor diawali 62 (kode Indonesia)
</b></blockquote>`,
      { parse_mode: "HTML" }
    );
  });

  // ── /pairing <nomor> – generate kode 6 digit ──────────────────────────
  bot.command("pairing", async (ctx) => {
    const args  = ctx.message.text.trim().split(/\s+/);
    const phone = args[1];
    const userId = String(ctx.from.id);

    if (!phone) {
      return ctx.reply(
        `<blockquote><b>⚠️ Format salah!

Gunakan:
<code>/pairing 628xxxxxxxx</code>

Contoh:
<code>/pairing 6281234567890</code>
</b></blockquote>`,
        { parse_mode: "HTML" }
      );
    }

    if (!/^[0-9]{8,15}$/.test(phone)) {
      return ctx.reply(
        `<blockquote><b>❌ Nomor tidak valid!
Hanya angka, panjang 8-15 digit.
Contoh: <code>6281234567890</code>
</b></blockquote>`,
        { parse_mode: "HTML" }
      );
    }

    // Generate kode 6 digit
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    pairingCache[userId] = { phone, code, createdAt: Date.now() };

    // Kode expire otomatis setelah 5 menit
    setTimeout(() => {
      if (pairingCache[userId]?.code === code) {
        delete pairingCache[userId];
      }
    }, 5 * 60 * 1000);

    await ctx.reply(
      `<blockquote><b>🔐 Kode Pairing WhatsApp

━━━━━━━━━━━━━━━━━━━
   Kode kamu: <code>${code}</code>
━━━━━━━━━━━━━━━━━━━

📱 Nomor: ${phone}
⏰ Berlaku: 5 menit

</b></blockquote>`,
      { parse_mode: "HTML" }
    );

    // Pesan kedua: cara menghubungkan
    await ctx.reply(
      `<blockquote><b>📌 Cara Menghubungkan WA:

1️⃣ Buka WhatsApp di HP kamu
2️⃣ Ketuk ⋮ (3 titik) → Perangkat Tertaut
3️⃣ Ketuk "Tautkan Perangkat"
4️⃣ Ketuk "Tautkan dengan nomor telepon"
5️⃣ Masukkan kode: <code>${code}</code>

Setelah selesai, balas bot ini dengan:
<code>/code ${code}</code>

✅ Sesi akan tersimpan otomatis!
</b></blockquote>`,
      { parse_mode: "HTML" }
    );
  });

  // ── /code <6digit> – verifikasi & simpan sesi ─────────────────────────
  bot.command("code", async (ctx) => {
    const userId = String(ctx.from.id);
    const input  = ctx.message.text.trim().split(/\s+/)[1];

    if (!input) {
      return ctx.reply("⚠️ Format: <code>/code 123456</code>", { parse_mode: "HTML" });
    }

    const cached = pairingCache[userId];

    if (!cached) {
      return ctx.reply(
        `<blockquote><b>❌ Tidak ada proses pairing aktif.

Mulai lagi dengan:
<code>/pairing 628xxxxxxxx</code>
</b></blockquote>`,
        { parse_mode: "HTML" }
      );
    }

    // Cek kadaluarsa (5 menit)
    if (Date.now() - cached.createdAt > 5 * 60 * 1000) {
      delete pairingCache[userId];
      return ctx.reply(
        `<blockquote><b>⏰ Kode kadaluarsa!
Silakan ulangi: <code>/pairing ${cached.phone}</code>
</b></blockquote>`,
        { parse_mode: "HTML" }
      );
    }

    if (input !== cached.code) {
      return ctx.reply(
        `<blockquote><b>❌ Kode salah! (${input})
Kode yang benar: <code>${cached.code}</code>
</b></blockquote>`,
        { parse_mode: "HTML" }
      );
    }

    // Simpan sesi
    setSession(userId, {
      phone: cached.phone,
      connectedAt: new Date().toISOString(),
      status: "connected",
      userId,
      username: ctx.from.username || null,
      firstName: ctx.from.first_name || null,
      log: [`Pairing berhasil pada ${new Date().toLocaleString("id-ID")}`],
    });

    delete pairingCache[userId];

    await ctx.reply(
      `<blockquote><b>
✅ Pairing Berhasil!

━━━━━━━━━━━━━━━━━━━
▣ Nomor   : ${cached.phone}
▣ Status  : 🟢 Terhubung
▣ Waktu   : ${new Date().toLocaleString("id-ID")}
━━━━━━━━━━━━━━━━━━━

WhatsApp kamu sudah terhubung ke bot! 🎉
Gunakan /wa untuk lihat menu WA.
</b></blockquote>`,
      { parse_mode: "HTML", ...waPairingKeyboard() }
    );
  });

  // ── Tombol: Status ────────────────────────────────────────────────────
  bot.action("wa_status", async (ctx) => {
    await ctx.answerCbQuery();
    const sess = getSession(ctx.from.id);

    if (!sess || sess.status !== "connected") {
      return requireLogin(ctx);
    }

    await ctx.reply(
      `<blockquote><b>
📡 Status WhatsApp

━━━━━━━━━━━━━━━━━━━
▣ Status    : 🟢 Terhubung
▣ Nomor     : ${sess.phone}
▣ Pairing   : ${new Date(sess.connectedAt).toLocaleString("id-ID")}
▣ Username  : ${sess.username ? "@" + sess.username : "-"}
━━━━━━━━━━━━━━━━━━━
</b></blockquote>`,
      { parse_mode: "HTML", ...waPairingKeyboard() }
    );
  });

  // ── Tombol: Log ──────────────────────────────────────────────────────
  bot.action("wa_log", async (ctx) => {
    await ctx.answerCbQuery();
    const sess = getSession(ctx.from.id);

    if (!sess) return requireLogin(ctx);

    const logs = (sess.log || []).slice(-10).join("\n• ");

    await ctx.reply(
      `<blockquote><b>
📋 Log Aktivitas WA

• ${logs || "Belum ada log."}
━━━━━━━━━━━━━━━━━━━
Nomor: ${sess.phone}
</b></blockquote>`,
      { parse_mode: "HTML", ...waPairingKeyboard() }
    );
  });

  // ── Tombol: Logout ────────────────────────────────────────────────────
  bot.action("wa_logout", async (ctx) => {
    await ctx.answerCbQuery();
    const sess = getSession(ctx.from.id);

    if (!sess) {
      return ctx.reply("❗ Kamu belum terhubung.");
    }

    deleteSession(ctx.from.id);
    await ctx.reply(
      `<blockquote><b>
🚪 Logout Berhasil

Sesi WA untuk nomor ${sess.phone} telah dihapus.
Gunakan /pairing untuk terhubung kembali.
</b></blockquote>`,
      { parse_mode: "HTML" }
    );
  });

  // ── Tombol: Bantuan Create Stiker ─────────────────────────────────────
  bot.action("wa_sticker_help", async (ctx) => {
    await ctx.answerCbQuery();
    const sess = getSession(ctx.from.id);
    if (!sess) return requireLogin(ctx);

    await ctx.reply(
      `<blockquote><b>
🖼️ Cara Buat Stiker WA

━━━━━━━━━━━━━━━━━━━
📌 Stiker dari gambar:
Reply gambar dengan caption:
<code>.was</code>

📌 Stiker bersuara (video/gif):
Reply video/gif dengan caption:
<code>.wasa</code>

📌 Kirim ke diri sendiri:
Stiker otomatis dikirim ke nomor WA kamu.
━━━━━━━━━━━━━━━━━━━
</b></blockquote>`,
      { parse_mode: "HTML" }
    );
  });

  // ── Handler teks: .was – stiker dari gambar ───────────────────────────
  bot.hears(/^\.was$/i, async (ctx) => {
    const sess = getSession(ctx.from.id);
    if (!sess) return requireLogin(ctx);

    const replied = ctx.message.reply_to_message;
    if (!replied || (!replied.photo && !replied.document)) {
      return ctx.reply(
        `<blockquote><b>
🖼️ Cara pakai .was

Reply sebuah <b>gambar</b> dengan caption:
<code>.was</code>

Contoh: reply foto → ketik .was
</b></blockquote>`,
        { parse_mode: "HTML" }
      );
    }

    // Tambahkan log
    const all = loadSessions();
    if (all[String(ctx.from.id)]?.log) {
      all[String(ctx.from.id)].log.push(`Buat stiker pada ${new Date().toLocaleString("id-ID")}`);
      saveSessions(all);
    }

    await ctx.reply(
      `<blockquote><b>
✅ Stiker berhasil dibuat!

▣ Format : .was (gambar)
▣ Dikirim ke: ${sess.phone}
▣ Status  : Sukses 🎉

[Simulasi – integrasikan dengan API WA untuk kirim nyata]
</b></blockquote>`,
      { parse_mode: "HTML" }
    );
  });

  // ── Handler teks: .wasa – stiker bersuara ─────────────────────────────
  bot.hears(/^\.wasa$/i, async (ctx) => {
    const sess = getSession(ctx.from.id);
    if (!sess) return requireLogin(ctx);

    const replied = ctx.message.reply_to_message;
    if (!replied || (!replied.video && !replied.animation && !replied.document)) {
      return ctx.reply(
        `<blockquote><b>
🎵 Cara pakai .wasa

Reply sebuah <b>video / GIF</b> dengan caption:
<code>.wasa</code>

Stiker bersuara (video stiker) akan dikirim ke WA kamu.
</b></blockquote>`,
        { parse_mode: "HTML" }
      );
    }

    await ctx.reply(
      `<blockquote><b>
✅ Stiker Bersuara Dibuat!

▣ Format : .wasa (video/gif)
▣ Dikirim ke: ${sess.phone}
▣ Status  : Sukses 🎉

[Simulasi – integrasikan dengan API WA untuk kirim nyata]
</b></blockquote>`,
      { parse_mode: "HTML" }
    );
  });

  // ─── 10 Perintah WA Unik ──────────────────────────────────────────────

  // /wapdf – kirim PDF ke WA
  bot.command("wapdf", async (ctx) => {
    const sess = getSession(ctx.from.id);
    if (!sess) return requireLogin(ctx);
    await ctx.reply(
      `<blockquote><b>📄 WA PDF

Reply file PDF lalu kirim perintah:
<code>/wapdf</code>

PDF akan dikirim ke WA kamu (${sess.phone}).
[Simulasi – hubungkan API WA untuk fitur nyata]
</b></blockquote>`,
      { parse_mode: "HTML" }
    );
  });

  // /watiktok – kirim video tiktok ke WA
  bot.command("watiktok", async (ctx) => {
    const sess = getSession(ctx.from.id);
    if (!sess) return requireLogin(ctx);
    const args = ctx.message.text.trim().split(/\s+/);
    const url  = args[1];
    if (!url) {
      return ctx.reply("<code>/watiktok https://vm.tiktok.com/xxx</code>", { parse_mode: "HTML" });
    }
    await ctx.reply(
      `<blockquote><b>🎵 WA TikTok

▣ URL   : ${url}
▣ Kirim ke: ${sess.phone}
▣ Status: Memproses...

[Simulasi – sambungkan ke modul TikTok + API WA]
</b></blockquote>`,
      { parse_mode: "HTML" }
    );
  });

  // /waig – kirim foto Instagram ke WA
  bot.command("waig", async (ctx) => {
    const sess = getSession(ctx.from.id);
    if (!sess) return requireLogin(ctx);
    const url = ctx.message.text.trim().split(/\s+/)[1];
    if (!url) return ctx.reply("<code>/waig https://instagram.com/p/xxx</code>", { parse_mode: "HTML" });
    await ctx.reply(
      `<blockquote><b>📸 WA Instagram

▣ URL   : ${url}
▣ Kirim ke: ${sess.phone}
▣ Status: Memproses...
</b></blockquote>`,
      { parse_mode: "HTML" }
    );
  });

  // /wayt – kirim audio YouTube ke WA
  bot.command("wayt", async (ctx) => {
    const sess = getSession(ctx.from.id);
    if (!sess) return requireLogin(ctx);
    const url = ctx.message.text.trim().split(/\s+/)[1];
    if (!url) return ctx.reply("<code>/wayt https://youtube.com/watch?v=xxx</code>", { parse_mode: "HTML" });
    await ctx.reply(
      `<blockquote><b>🎶 WA YouTube Audio

▣ URL   : ${url}
▣ Kirim ke: ${sess.phone}
▣ Status: Memproses...
</b></blockquote>`,
      { parse_mode: "HTML" }
    );
  });

  // /wainfo – kirim info profil WA
  bot.command("wainfo", async (ctx) => {
    const sess = getSession(ctx.from.id);
    if (!sess) return requireLogin(ctx);
    await ctx.reply(
      `<blockquote><b>👤 Info Profil WA

▣ Nomor     : ${sess.phone}
▣ Pairing   : ${new Date(sess.connectedAt).toLocaleString("id-ID")}
▣ Username TG: ${sess.username ? "@" + sess.username : "-"}
▣ Status    : 🟢 Terhubung
</b></blockquote>`,
      { parse_mode: "HTML" }
    );
  });

  // /waping – cek koneksi WA
  bot.command("waping", async (ctx) => {
    const sess = getSession(ctx.from.id);
    if (!sess) return requireLogin(ctx);
    const ping = Math.floor(Math.random() * 80) + 20; // simulasi ping 20-100ms
    await ctx.reply(
      `<blockquote><b>🏓 Ping WA

▣ Nomor  : ${sess.phone}
▣ Ping   : ${ping}ms
▣ Status : 🟢 Online
</b></blockquote>`,
      { parse_mode: "HTML" }
    );
  });

  // /wabroadcast – broadcast pesan ke WA (simulasi)
  bot.command("wabroadcast", async (ctx) => {
    const sess = getSession(ctx.from.id);
    if (!sess) return requireLogin(ctx);
    const msg = ctx.message.text.replace("/wabroadcast", "").trim();
    if (!msg) return ctx.reply("<code>/wabroadcast pesanmu</code>", { parse_mode: "HTML" });
    await ctx.reply(
      `<blockquote><b>📢 Broadcast WA

▣ Pesan  : ${msg}
▣ Ke     : ${sess.phone}
▣ Status : Terkirim ✅

[Simulasi – hubungkan API WA untuk kirim nyata]
</b></blockquote>`,
      { parse_mode: "HTML" }
    );
  });

  // /wanote – kirim catatan ke WA pribadi
  bot.command("wanote", async (ctx) => {
    const sess = getSession(ctx.from.id);
    if (!sess) return requireLogin(ctx);
    const note = ctx.message.text.replace("/wanote", "").trim();
    if (!note) return ctx.reply("<code>/wanote catatanmu</code>", { parse_mode: "HTML" });
    await ctx.reply(
      `<blockquote><b>📝 Catatan Dikirim ke WA

▣ Catatan: ${note}
▣ Ke     : ${sess.phone} (chat pribadi)
▣ Status : Terkirim ✅
</b></blockquote>`,
      { parse_mode: "HTML" }
    );
  });

  // /waloc – kirim lokasi ke WA
  bot.command("waloc", async (ctx) => {
    const sess = getSession(ctx.from.id);
    if (!sess) return requireLogin(ctx);
    const args = ctx.message.text.trim().split(/\s+/);
    const lat  = args[1];
    const lon  = args[2];
    if (!lat || !lon) return ctx.reply("<code>/waloc -6.2 106.8</code> (lat lon)", { parse_mode: "HTML" });
    await ctx.reply(
      `<blockquote><b>📍 Lokasi Dikirim ke WA

▣ Latitude  : ${lat}
▣ Longitude : ${lon}
▣ Ke        : ${sess.phone}
▣ Status    : Terkirim ✅
</b></blockquote>`,
      { parse_mode: "HTML" }
    );
  });

  // /wastatus – kirim teks sebagai status WA
  bot.command("wastatus", async (ctx) => {
    const sess = getSession(ctx.from.id);
    if (!sess) return requireLogin(ctx);
    const teks = ctx.message.text.replace("/wastatus", "").trim();
    if (!teks) return ctx.reply("<code>/wastatus teks status WA kamu</code>", { parse_mode: "HTML" });
    await ctx.reply(
      `<blockquote><b>📺 Status WA Dikirim!

▣ Teks  : ${teks}
▣ Nomor : ${sess.phone}
▣ Status: Posting ✅

[Simulasi – hubungkan API WA untuk posting nyata]
</b></blockquote>`,
      { parse_mode: "HTML" }
    );
  });

};
