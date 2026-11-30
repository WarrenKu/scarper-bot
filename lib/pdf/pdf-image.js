
const { Buffer } = require("buffer");

async function pdfToImages(buffer, options = {}) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        throw new Error("File PDF kosong atau tidak valid.");
    }

    const maxPages = options.maxPages ?? 50;
    const scale = options.scale ?? 1.5;

    if (!Number.isInteger(maxPages) || maxPages < 1) {
        throw new Error("maxPages harus berupa bilangan positif.");
    }

    if (typeof scale !== "number" || scale <= 0) {
        throw new Error("Scale harus lebih besar dari 0.");
    }

    // Import ESM secara lazy, bukan top-level await.
    const { pdf } = await import("pdf-to-img");
    const document = await pdf(buffer, { scale });

    const images = [];

    for await (const page of document) {
        if (images.length >= maxPages) {
            throw new Error(
                `PDF melebihi batas ${maxPages} halaman.`
            );
        }

        images.push(Buffer.from(page));
    }

    if (images.length === 0) {
        throw new Error("Tidak ada halaman yang berhasil diproses.");
    }

    return images;
}

module.exports = { pdfToImages };
