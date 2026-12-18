import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyBaseLogger } from 'fastify';
import { MAX_HTML, PdfError, PdfMaker, findBrowser } from '../src/pdf.js';

const quiet = { info() {}, warn() {}, error() {} } as unknown as FastifyBaseLogger;
const BROWSER = findBrowser();

describe('PDF export', () => {
  it('says so when there is no browser', async () => {
    const pdf = new PdfMaker(quiet, { browser: null });
    expect(pdf.available).toBe(false);
    await expect(pdf.render('<p>hi</p>')).rejects.toMatchObject({ code: 'no_browser' });
  });

  it('trusts only the browser path it was given', () => {
    expect(findBrowser({ CCA_BROWSER: '/nowhere/chromium' })).toBeNull();
  });

  it('refuses a page that is too large', async () => {
    const pdf = new PdfMaker(quiet, { browser: process.execPath });
    await expect(pdf.render('x'.repeat(MAX_HTML + 1))).rejects.toMatchObject({ code: 'too_large' });
  });

  it('turns exports away when the line is full', async () => {
    // A "browser" that never starts: node itself, so the first export holds its slot until the timeout.
    const pdf = new PdfMaker(quiet, { browser: process.execPath, concurrency: 1, queue: 0, timeoutMs: 3000 });
    const first = pdf.render('<p>one</p>').catch((e: unknown) => e);
    await expect(pdf.render('<p>two</p>')).rejects.toMatchObject({ code: 'busy' });
    expect(await first).toBeInstanceOf(PdfError);
  });

  describe.skipIf(!BROWSER)(`with ${BROWSER}`, () => {
    let hits: string[] = [];
    let origin = '';
    const server = http.createServer((req, res) => {
      hits.push(req.url ?? '');
      res.end('x');
    });
    beforeAll(async () => {
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(() => new Promise<void>((r) => server.close(() => r())));

    it('prints a page to a PDF file', async () => {
      const pdf = new PdfMaker(quiet, { browser: BROWSER });
      const page =
        '<!doctype html><style>@page{size:A4;margin:10mm}body{background:#123;color:#fff}</style>' +
        '<h1>Coverage</h1><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">' +
        '<p style="break-before:page">Page two</p>';
      const out = await pdf.render(page);
      expect(out.subarray(0, 5).toString()).toBe('%PDF-');
      expect(out.toString('latin1').match(/\/Type\s*\/Page[^s]/g)?.length).toBe(2);
    }, 60_000);

    it('lets the page fetch nothing and run nothing', async () => {
      hits = [];
      const pdf = new PdfMaker(quiet, { browser: BROWSER });
      const out = await pdf.render(
        `<link rel="stylesheet" href="${origin}/css"><img src="${origin}/img">` +
          `<iframe src="${origin}/frame"></iframe><iframe src="file:///etc/passwd"></iframe>` +
          `<script src="${origin}/js"></script><script>fetch('${origin}/fetch')</script>` +
          `<object data="${origin}/object"></object><p>still printed</p>`,
      );
      expect(out.subarray(0, 5).toString()).toBe('%PDF-');
      await new Promise((r) => setTimeout(r, 200));
      expect(hits).toEqual([]);
    }, 60_000);
  });
});
