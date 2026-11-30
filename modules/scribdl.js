
const { Input } = require('telegraf');
const fs = require('fs');
const path = require('path');
const { downloadDocument } = require('../lib/scribdl/direct');

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char]);
}

module.exports = (bot) => {
  const active = new Set();

  async function processScribd(ctx, url, pages = 'all') {
    const key = `${ctx.chat.id}:${ctx.from.id}`;

    if (active.has(key)) {
      return ctx.reply('⏳ Dokumen kamu sebelumnya masih diproses.');
    }

    active.add(key);
    let status;

    try {
      status = await ctx.reply('⏳ Mengambil metadata dan memproses PDF...');

      const result = await downloadDocument(url, { pages });

      if (!result.file || !fs.existsSync(result.file)) {
        throw new Error('File PDF tidak ditemukan.');
      }

      const caption = [
        '╭━〔 SCRIBD 𝗧𝗢𝗢𝗟𝗦 〕━━',
        `┃ user: ${escapeHtml(result.uploader)}`,
        `┃ judul: ${escapeHtml(result.title)}`,
        `┃ halaman: ${result.pages}`,
        '╰━━━━━━━━━━━━'
      ].join('\n');

      const filename = path.basename(result.file);

      await ctx.replyWithDocument(
        Input.fromLocalFile(result.file, filename),
        { caption, parse_mode: 'HTML' }
      );
    } catch (error) {
      console.error('[SCRIBDL]', error);

      await ctx.reply(
        `❌ Gagal memproses dokumen.\n${error.message}`
      );
    } finally {
      active.delete(key);

      if (status) {
        await ctx.telegram.deleteMessage(
          ctx.chat.id,
          status.message_id
        ).catch(() => {});
      }
    }
  }

  bot.command('scribdl', async (ctx) => {
    const input = ctx.message.text
      .replace(/^\/scribdl(?:@\w+)?\s*/i, '')
      .trim();

    const parts = input.split(/\s+/).filter(Boolean);

    if (!parts[0]) {
      return ctx.reply(
        '📚 SCRIBD TOOLS\n\n' +
        '/scribdl URL\n' +
        '/scribdl URL 1-5'
      );
    }

    return processScribd(ctx, parts[0], parts[1] || 'all');
  });

  bot.hears(
    /https?:\/\/(?:www\.|id\.)?scribd\.com\/(?:document|presentation|doc|book|article)\/\d+[^\s]*/i,
    async (ctx) => {
      const match = ctx.message.text.match(
        /https?:\/\/(?:www\.|id\.)?scribd\.com\/(?:document|presentation|doc|book|article)\/\d+[^\s]*/i
      );

      if (!match) return;

      const url = match[0].replace(/[),.!?]+$/, '');
      return processScribd(ctx, url);
    }
  );
};
