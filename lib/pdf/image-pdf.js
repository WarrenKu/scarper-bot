
const { PDFDocument } = require("pdf-lib");

async function imagesToPdf(images, options = {}) {
    if (!Array.isArray(images) || images.length === 0) {
        throw new Error("Tidak ada gambar untuk dijadikan PDF.");
    }

    const maxPages = options.maxPages ?? 50;

    if (images.length > maxPages) {
        throw new Error(`Maksimal ${maxPages} gambar.`);
    }

    const pdfDoc = await PDFDocument.create();

    for (const image of images) {
        if (!Buffer.isBuffer(image) || image.length === 0) {
            throw new Error("Data gambar kosong atau tidak valid.");
        }

        let embeddedImage;

        // Deteksi format gambar berdasarkan signature file
        if (
            image[0] === 0xFF &&
            image[1] === 0xD8 &&
            image[2] === 0xFF
        ) {
            embeddedImage = await pdfDoc.embedJpg(image);
        } else if (
            image.toString("ascii", 0, 8) ===
            "\x89PNG\r\n\x1A\n"
        ) {
            embeddedImage = await pdfDoc.embedPng(image);
        } else {
            throw new Error(
                "Format gambar belum didukung. Gunakan JPG atau PNG."
            );
        }

        const page = pdfDoc.addPage([
            embeddedImage.width,
            embeddedImage.height
        ]);

        page.drawImage(embeddedImage, {
            x: 0,
            y: 0,
            width: embeddedImage.width,
            height: embeddedImage.height
        });
    }

    return Buffer.from(await pdfDoc.save());
}

module.exports = { imagesToPdf };
