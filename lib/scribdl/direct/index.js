
const { chromium } = require('playwright');
const { PDFDocument } = require('pdf-lib');
const fs = require('fs/promises');
const path = require('path');

const OUTPUT_DIR = path.resolve(__dirname, '../../../downloads');

function parseScribdUrl(input) {
  let url;

  try {
    url = new URL(String(input).trim());
  } catch {
    throw new Error('URL Scribd tidak valid.');
  }

  if (!/(^|\.)scribd\.com$/i.test(url.hostname)) {
    throw new Error('URL harus berasal dari Scribd.');
  }

  const match = url.pathname.match(
    /^\/(?:document|presentation|doc|book|article)\/(\d+)(?:\/|$)/
  );

  if (!match) {
    throw new Error('ID dokumen Scribd tidak ditemukan.');
  }

  return {
    id: match[1],
    url: `https://www.scribd.com${url.pathname}`
  };
}

function cleanFilename(value) {
  return String(value || '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/[. ]+$/, '')
    .trim()
    .slice(0, 150);
}

async function getMetadata(page, url) {
  await page.goto(url, {
    waitUntil: 'domcontentloaded',
    timeout: 45000
  });

  await page.locator('body').waitFor({ timeout: 15000 });

  return page.evaluate(() => {
    const meta = (...selectors) => {
      for (const selector of selectors) {
        const el = document.querySelector(selector);
        const value = el?.getAttribute('content')?.trim();

        if (value) return value;
      }

      return '';
    };

    const cleanTitle = (value) => String(value || '')
      .replace(/\s*[|–—-]\s*Scribd\s*$/i, '')
      .replace(/\s*\|\s*PDF\s*\|.*$/i, '')
      .trim();

    let title = cleanTitle(
      meta(
        'meta[property="og:title"]',
        'meta[name="twitter:title"]',
        'meta[name="title"]'
      )
    );

    if (!title || /^scribd$/i.test(title)) {
      title = cleanTitle(document.title);
    }

    if (!title || /^scribd$/i.test(title)) {
      title = '';
    }

    let uploader = meta(
      'meta[name="author"]',
      'meta[property="article:author"]'
    );

    // Cari tautan profil pengunggah di halaman dokumen.
    if (!uploader) {
      const links = [...document.querySelectorAll('a[href*="/user/"]')];

      const author = links.find(el => {
        const text = el.innerText.trim();

        return text &&
          !/masuk|login|sign up|ikuti|follow/i.test(text);
      });

      if (author) {
        uploader = author.innerText.trim();
      }
    }

    // Fallback untuk halaman berbahasa Indonesia.
    if (!uploader) {
      const text = document.body?.innerText || '';
      const match = text.match(
        /Diunggah oleh\s*([\s\S]{0,150})/i
      );

      if (match) {
        uploader = match[1]
          .split(/\n/)
          .map(s => s.trim())
          .find(Boolean) || '';
      }
    }

    const pageText = document.body?.innerText || '';
    const pageMatch = pageText.match(
      /(\d[\d,.]*)\s+halaman\b/i
    );

    return {
      title,
      uploader,
      pageCount: pageMatch
        ? Number(pageMatch[1].replace(/[,.]/g, ''))
        : 0
    };
  });
}

async function downloadDocument(input, options = {}) {
  const { id, url } = parseScribdUrl(input);

  const {
    pages = 'all',
    delay = 400,
    scale = 1
  } = options;

  if (![1, 2].includes(Number(scale))) {
    throw new Error('Scale harus 1 atau 2.');
  }

  if (!Number.isFinite(Number(delay)) ||
      Number(delay) < 0 || Number(delay) > 10000) {
    throw new Error('Delay harus antara 0 dan 10000 ms.');
  }

  await fs.mkdir(OUTPUT_DIR, { recursive: true });

  const browser = await chromium.launch({ headless: true });

  try {
    const context = await browser.newContext({
      viewport: { width: 1200, height: 1600 },
      deviceScaleFactor: Number(scale)
    });

    const page = await context.newPage();

    // Ambil metadata halaman asli terlebih dahulu.
    const metadata = await getMetadata(page, url);

    // Jangan membuat judul palsu jika metadata gagal dibaca.
    const title = metadata.title || 'Judul tidak diketahui';
    const uploader = metadata.uploader || 'Tidak diketahui';

    // Buka tampilan dokumen untuk menangkap halaman yang tersedia.
    const embedUrl =
      `https://www.scribd.com/embeds/${id}/content` +
      '?start_page=1&view_mode=scroll';

    const response = await page.goto(embedUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 45000
    });

    if (!response || !response.ok()) {
      throw new Error('Halaman embed tidak dapat diakses.');
    }

    await page.waitForTimeout(1500);

    const locator = page.locator('.outer_page');
    const count = await locator.count();

    if (!count) {
      throw new Error(
        'Halaman dokumen tidak ditemukan. ' +
        'Dokumen mungkin tidak tersedia atau struktur Scribd berubah.'
      );
    }

    let indices;

    if (pages === 'all') {
      indices = Array.from({ length: count }, (_, i) => i);
    } else {
      const selected = new Set();

      for (const part of String(pages).split(',')) {
        const match = part.trim().match(/^(\d+)(?:-(\d+))?$/);

        if (!match) {
          throw new Error('Format halaman tidak valid. Contoh: 1-5');
        }

        const start = Number(match[1]);
        const end = Number(match[2] || match[1]);

        if (start < 1 || end < start || end > count) {
          throw new Error(`Halaman harus berada dalam rentang 1-${count}.`);
        }

        for (let i = start; i <= end; i++) {
          selected.add(i - 1);
        }
      }

      indices = [...selected].sort((a, b) => a - b);
    }

    const pdf = await PDFDocument.create();

    for (const index of indices) {
      const element = locator.nth(index);

      await element.scrollIntoViewIfNeeded();
      await page.waitForTimeout(Number(delay));

      const imageBytes = await element.screenshot({
        type: 'png',
        animations: 'disabled'
      });

      const image = await pdf.embedPng(imageBytes);
      const pdfPage = pdf.addPage([image.width, image.height]);

      pdfPage.drawImage(image, {
        x: 0,
        y: 0,
        width: image.width,
        height: image.height
      });
    }

    const filename = `${cleanFilename(title) || 'Document'}.pdf`;
    const destination = path.join(OUTPUT_DIR, filename);

    await fs.writeFile(destination, await pdf.save());

    return {
      id,
      title,
      uploader,
      pages: indices.length,
      file: destination
    };
  } finally {
    await browser.close();
  }
}

module.exports = { downloadDocument };
