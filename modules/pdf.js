const { pdfToImages } = require("../lib/pdf/pdf-image");
const imagePdf = require("../lib/pdf/image-pdf");

const MAX_FILE_SIZE = 15 * 1024 * 1024;
const MAX_PAGES = 50;

// Menyimpan sesi pembuatan PDF yang menunggu nama
const pendingImagePdf = new Map();

function sanitizePdfName(name) {
    return String(name || "")
        .replace(/\.pdf$/i, "")
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, "")
        .trim()
        .slice(0, 80) ||
        `azee-${Math.floor(Date.now() / 1000)}`;
}

function getPdfFilename(name) {
    return `${sanitizePdfName(name)}.pdf`;
}

function getRandomPdfFilename() {
    return `azee-${Math.floor(Date.now() / 1000)}.pdf`;
}

// Membuat PDF dari kumpulan buffer gambar
async function createPdf(images) {
    if (!Array.isArray(images) || images.length === 0) {
        throw new Error("Tidak ada gambar untuk dijadikan PDF.");
    }

    let pdfBuffer;

    if (typeof imagePdf.imagesToPdf === "function") {
        pdfBuffer = await imagePdf.imagesToPdf(images, {
            maxPages: MAX_PAGES
        });
    } else if (typeof imagePdf.default === "function") {
        pdfBuffer = await imagePdf.default(images, {
            maxPages: MAX_PAGES
        });
    } else {
        throw new Error(
            "Fungsi imagesToPdf tidak ditemukan di lib/pdf/image-pdf.js."
        );
    }

    if (!Buffer.isBuffer(pdfBuffer)) {
        throw new Error("Library image-pdf tidak menghasilkan Buffer PDF.");
    }

    return pdfBuffer;
}

// Mengunduh file Telegram menjadi Buffer
async function downloadTelegramFile(ctx, fileId) {
    const url = await ctx.telegram.getFileLink(fileId);
    const response = await fetch(url.href);

    if (!response.ok) {
        throw new Error("Gagal mengunduh file dari Telegram.");
    }

    const buffer = Buffer.from(await response.arrayBuffer());

    if (buffer.length > MAX_FILE_SIZE) {
        throw new Error("Ukuran file melebihi batas 15 MB.");
    }

    return buffer;
}

module.exports = (bot) => {

    // ==========================================
    // PDF TO IMAGE
    // Penggunaan: reply file PDF dengan /pdfimage
    // ==========================================
    bot.command("pdfimage", async (ctx) => {
        const document = ctx.message.reply_to_message?.document;

        if (!document) {
            return ctx.reply(
                "╭━〔 PDF 𝗧𝗢𝗢𝗟𝗦 〕━━\n" +
                "┃ metode: /pdfimage\n" +
                "┃ cara: reply file PDF\n" +
                "╰━━━━━━━━━━━━"
            );
        }

        const isPdf =
            document.mime_type === "application/pdf" ||
            document.file_name?.toLowerCase().endsWith(".pdf");

        if (!isPdf) {
            return ctx.reply("❌ File yang kamu balas bukan PDF.");
        }

        if (document.file_size > MAX_FILE_SIZE) {
            return ctx.reply("❌ Maksimal ukuran PDF 15 MB.");
        }

        const status = await ctx.reply(
            "⏳ Sedang memproses PDF..."
        );

        try {
            const buffer = await downloadTelegramFile(
                ctx,
                document.file_id
            );

            const images = await pdfToImages(buffer, {
                scale: 1.5,
                maxPages: MAX_PAGES
            });

            const title = (document.file_name || "document.pdf")
                .replace(/[\r\n]/g, " ")
                .slice(0, 100);

            // Telegram membatasi satu media group maksimal 10 item
            for (let i = 0; i < images.length; i += 10) {
                const chunk = images.slice(i, i + 10);

                const media = chunk.map((image, index) => {
                    const page = i + index + 1;

                    return {
                        type: "photo",
                        media: {
                            source: image,
                            filename: `page-${page}.png`
                        },
                        caption:
                            "╭━〔 PDF 𝗧𝗢𝗢𝗟𝗦 〕━━\n" +
                            "┃ metode: /pdfimage\n" +
                            `┃ judul: ${title}\n` +
                            `┃ halaman: ${page}/${images.length}\n` +
                            "╰━━━━━━━━━━━━"
                    };
                });

                await ctx.replyWithMediaGroup(media);
            }

        } catch (error) {
            console.error("[PDF-IMAGE]", error);

            await ctx.reply(
                `❌ Gagal mengubah PDF: ${
                    String(error.message).slice(0, 250)
                }`
            );
        } finally {
            await ctx.telegram.deleteMessage(
                ctx.chat.id,
                status.message_id
            ).catch(() => {});
        }
    });


    // ==========================================
    // IMAGE TO PDF
    // /imagepdf
    // /imagepdf nama-file
    // Reply foto dengan /imagepdf
    // ==========================================
    bot.command("imagepdf", async (ctx) => {
        const message = ctx.message;
        const replied = message.reply_to_message;

        const args = (message.text || "")
            .replace(/^\/imagepdf(?:@\w+)?/i, "")
            .trim();

        const images = [];

        // Foto yang dibalas
        if (replied?.photo?.length) {
            images.push(
                replied.photo[replied.photo.length - 1].file_id
            );
        } else if (
            replied?.document?.mime_type?.startsWith("image/")
        ) {
            images.push(replied.document.file_id);
        }

        // Foto yang dikirim bersama command
        if (message.photo?.length) {
            images.push(
                message.photo[message.photo.length - 1].file_id
            );
        }

        if (images.length === 0) {
            return ctx.reply(
                "╭━〔 PDF 𝗧𝗢𝗢𝗟𝗦 〕━━\n" +
                "┃ metode: /imagepdf\n" +
                "┃ cara: reply foto dengan /imagepdf\n" +
                "┃ contoh: /imagepdf tugas-sekolah\n" +
                "╰━━━━━━━━━━━━"
            );
        }

        const status = await ctx.reply(
            "⏳ Sedang menyiapkan gambar..."
        );

        try {
            const buffers = [];

            for (const fileId of images) {
                buffers.push(
                    await downloadTelegramFile(ctx, fileId)
                );
            }

            // Jika nama diberikan langsung
            if (args) {
                const pdfBuffer = await createPdf(buffers);
                const filename = getPdfFilename(args);

                await ctx.replyWithDocument(
                    {
                        source: pdfBuffer,
                        filename
                    },
                    {
                        caption:
                            "╭━〔 PDF 𝗧𝗢𝗢𝗟𝗦 〕━━\n" +
                            "┃ metode: /imagepdf\n" +
                            `┃ nama: ${filename}\n` +
                            `┃ gambar: ${buffers.length}\n` +
                            "┃ status: selesai\n" +
                            "╰━━━━━━━━━━━━"
                    }
                );

                return;
            }

            // Belum ada nama: tanyakan nama, hanya tombol Skip
            const key = `${ctx.chat.id}:${ctx.from.id}`;

            // Hapus sesi sebelumnya jika ada
            const previous = pendingImagePdf.get(key);

            if (previous?.promptMessageId) {
                await ctx.telegram.deleteMessage(
                    ctx.chat.id,
                    previous.promptMessageId
                ).catch(() => {});
            }

            const prompt = await ctx.reply(
                "╭━〔 PDF 𝗧𝗢𝗢𝗟𝗦 〕━━\n" +
                "┃ Nama file belum diisi, isi dulu.\n" +
                "┃ Jika tidak, tekan Skip.\n" +
                "╰━━━━━━━━━━━━",
                {
                    reply_parameters: {
                        message_id: message.message_id
                    },
                    reply_markup: {
                        inline_keyboard: [[
                            {
                                text: "⏭️ Skip",
                                callback_data: "imagepdf_skip"
                            }
                        ]]
                    }
                }
            );

            pendingImagePdf.set(key, {
                buffers,
                promptMessageId: prompt.message_id,
                waitingName: true
            });

        } catch (error) {
            console.error("[IMAGE-PDF]", error);

            await ctx.reply(
                `❌ Gagal membuat PDF: ${
                    String(error.message).slice(0, 250)
                }`
            );
        } finally {
            await ctx.telegram.deleteMessage(
                ctx.chat.id,
                status.message_id
            ).catch(() => {});
        }
    });


    // ==========================================
    // BUTTON: SKIP NAMA
    // Gunakan nama azeе-UNIX.pdf
    // ==========================================
    bot.action("imagepdf_skip", async (ctx) => {
        const key = `${ctx.chat.id}:${ctx.from.id}`;
        const pending = pendingImagePdf.get(key);

        if (!pending) {
            return ctx.answerCbQuery(
                "Sesi sudah berakhir. Jalankan /imagepdf lagi."
            );
        }

        await ctx.answerCbQuery("Sedang membuat PDF...");

        const status = await ctx.reply(
            "⏳ Sedang membuat PDF..."
        );

        try {
            const pdfBuffer = await createPdf(pending.buffers);

            await ctx.replyWithDocument(
                {
                    source: pdfBuffer,
                    filename: getRandomPdfFilename()
                },
                {
                    caption:
                        "╭━〔 PDF 𝗧𝗢𝗢𝗟𝗦 〕━━\n" +
                        "┃ metode: /imagepdf\n" +
                        `┃ gambar: ${pending.buffers.length}\n` +
                        "┃ nama: otomatis\n" +
                        "┃ status: selesai\n" +
                        "╰━━━━━━━━━━━━"
                }
            );

            await ctx.telegram.deleteMessage(
                ctx.chat.id,
                pending.promptMessageId
            ).catch(() => {});

            pendingImagePdf.delete(key);

        } catch (error) {
            console.error("[IMAGE-PDF-SKIP]", error);

            await ctx.reply(
                `❌ Gagal membuat PDF: ${
                    String(error.message).slice(0, 250)
                }`
            );
        } finally {
            await ctx.telegram.deleteMessage(
                ctx.chat.id,
                status.message_id
            ).catch(() => {});
        }
    });


    // ==========================================
    // MENERIMA NAMA PDF DARI PENGGUNA
    // Bisa reply pesan pertanyaan atau chat baru
    // ==========================================
    bot.on("text", async (ctx, next) => {
        const key = `${ctx.chat.id}:${ctx.from.id}`;
        const pending = pendingImagePdf.get(key);

        if (!pending || !pending.waitingName) {
            return next();
        }

        const repliedId =
            ctx.message.reply_to_message?.message_id;

        // Jika membalas pesan lain, jangan anggap sebagai nama
        if (
            repliedId &&
            repliedId !== pending.promptMessageId
        ) {
            return next();
        }

        const name = ctx.message.text.trim();

        if (
            !name ||
            name.startsWith("/") ||
            name.length > 100
        ) {
            return ctx.reply(
                "❌ Nama file tidak valid. Kirim nama file PDF lagi."
            );
        }

        const status = await ctx.reply(
            "⏳ Sedang membuat PDF..."
        );

        try {
            const pdfBuffer = await createPdf(pending.buffers);
            const filename = getPdfFilename(name);

            await ctx.replyWithDocument(
                {
                    source: pdfBuffer,
                    filename
                },
                {
                    caption:
                        "╭━〔 PDF 𝗧𝗢𝗢𝗟𝗦 〕━━\n" +
                        "┃ metode: /imagepdf\n" +
                        `┃ nama: ${filename}\n` +
                        `┃ gambar: ${pending.buffers.length}\n` +
                        "┃ status: selesai\n" +
                        "╰━━━━━━━━━━━━"
                }
            );

            await ctx.telegram.deleteMessage(
                ctx.chat.id,
                pending.promptMessageId
            ).catch(() => {});

            pendingImagePdf.delete(key);

        } catch (error) {
            console.error("[IMAGE-PDF-NAME]", error);

            await ctx.reply(
                `❌ Gagal membuat PDF: ${
                    String(error.message).slice(0, 250)
                }`
            );
        } finally {
            await ctx.telegram.deleteMessage(
                ctx.chat.id,
                status.message_id
            ).catch(() => {});
        }
    });

};
