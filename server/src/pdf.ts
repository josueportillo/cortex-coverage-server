/** Report export to PDF: the page sends the report's HTML, a headless Chromium prints it.
 *
 *  The HTML comes from a signed-in person's browser, so it is treated as untrusted. Each export
 *  gets a fresh browser with its own throwaway profile, JavaScript off, and every request other
 *  than inline data: URLs refused, so a report cannot make the server fetch anything (no other
 *  hosts, no cloud metadata endpoints, no files on disk). The reports the app builds are a single
 *  self-contained page, so nothing they need is lost.
 *
 *  The browser is CCA_BROWSER when set, otherwise the first one found in the usual places on
 *  Linux, Windows and macOS. The container image ships Debian's chromium. */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import puppeteer, { type Browser } from 'puppeteer-core';

export type PdfErrorCode = 'no_browser' | 'busy' | 'too_large' | 'timeout' | 'pdf_failed';

export class PdfError extends Error {
  constructor(
    readonly code: PdfErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** HTTP status for each error, for the API route. */
export const PDF_STATUS: Record<PdfErrorCode, number> = {
  no_browser: 501,
  busy: 503,
  too_large: 413,
  timeout: 504,
  pdf_failed: 502,
};

/** Largest HTML accepted. The expanded report with every use case is a few hundred KB. */
export const MAX_HTML = 30 * 1024 * 1024;

export function browserCandidates(env: NodeJS.ProcessEnv = process.env): string[] {
  const pf = env.ProgramFiles || 'C:\\Program Files';
  const pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  return [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/microsoft-edge',
    // Chrome before Edge: an Edge that is already open (or kept running by Startup boost) can
    // take over the launch and exit, so headless Edge is the last resort on Windows.
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ];
}

export function findBrowser(env: NodeJS.ProcessEnv = process.env): string | null {
  const set = (env.CCA_BROWSER ?? '').trim();
  // A path set on purpose is the only one tried, so a typo is reported instead of papered over.
  if (set) return fs.existsSync(set) ? set : null;
  return browserCandidates(env).find((b) => fs.existsSync(b)) ?? null;
}

export interface PdfOptions {
  /** Path to Chromium, Chrome or Edge; null for none. Default: findBrowser(). */
  browser?: string | null;
  /** Exports running at once; more wait in line. */
  concurrency?: number;
  /** Exports allowed to wait in line before new ones are turned away. */
  queue?: number;
  /** Longest one export may take, start to finish. */
  timeoutMs?: number;
}

export class PdfMaker {
  readonly browser: string | null;
  private readonly concurrency: number;
  private readonly queueMax: number;
  private readonly timeoutMs: number;
  private running = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(
    private readonly log: FastifyBaseLogger,
    opts: PdfOptions = {},
  ) {
    this.browser = opts.browser === undefined ? findBrowser() : opts.browser;
    this.concurrency = opts.concurrency ?? 2;
    this.queueMax = opts.queue ?? 8;
    this.timeoutMs = opts.timeoutMs ?? 90_000;
  }

  get available() {
    return !!this.browser;
  }

  async render(html: string): Promise<Buffer> {
    if (!this.browser)
      throw new PdfError(
        'no_browser',
        'No Chromium, Chrome or Edge was found on the server to make the PDF. Set CCA_BROWSER to its path.',
      );
    if (Buffer.byteLength(html) > MAX_HTML)
      throw new PdfError('too_large', 'The report is too large to print.');
    await this.slot();
    try {
      return await this.print(this.browser, html);
    } finally {
      this.running--;
      this.waiting.shift()?.();
    }
  }

  private async slot() {
    if (this.running < this.concurrency) {
      this.running++;
      return;
    }
    if (this.waiting.length >= this.queueMax)
      throw new PdfError('busy', 'The server is making other PDFs right now. Try again in a minute.');
    await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.running++;
  }

  private async print(executablePath: string, html: string): Promise<Buffer> {
    const started = Date.now();
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'cca-pdf-'));
    let browser: Browser | undefined;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      browser?.process()?.kill('SIGKILL');
    }, this.timeoutMs);
    try {
      browser = await puppeteer.launch({
        executablePath,
        headless: true,
        // Talk over a pipe: no debugging port is opened.
        pipe: true,
        userDataDir: path.join(dir, 'profile'),
        timeout: this.timeoutMs,
        // Chromium writes config, cache and crash folders under HOME: keep them in the temp
        // folder, which stays writable on a read-only root filesystem.
        env: {
          ...process.env,
          HOME: dir,
          XDG_CONFIG_HOME: path.join(dir, 'config'),
          XDG_CACHE_HOME: path.join(dir, 'cache'),
        },
        args: [
          // In a container (Docker's default seccomp, no-new-privileges, cap_drop ALL) Chromium
          // cannot build its own sandbox. JavaScript is off and every request is refused below,
          // so the page can do no more than lay out text and inline images.
          ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--disable-extensions',
          '--disable-background-networking',
          '--disable-sync',
          '--disable-crash-reporter',
          '--no-first-run',
          '--no-default-browser-check',
          '--mute-audio',
          '--hide-scrollbars',
          '--font-render-hinting=none',
        ],
      });
      const page = await browser.newPage();
      await page.setJavaScriptEnabled(false);
      await page.setRequestInterception(true);
      page.on('request', (r) => {
        const url = r.url();
        if (url.startsWith('data:') || url === 'about:blank') void r.continue();
        else void r.abort('blockedbyclient');
      });
      await page.setContent(html, { waitUntil: 'load', timeout: this.timeoutMs });
      const pdf = await page.pdf({
        printBackground: true,
        preferCSSPageSize: true,
        format: 'A4',
        timeout: this.timeoutMs,
      });
      const out = Buffer.from(pdf);
      this.log.info({ kb: Math.round(out.length / 1024), ms: Date.now() - started }, 'pdf made');
      return out;
    } catch (e) {
      if (timedOut) throw new PdfError('timeout', 'The browser took too long to make the PDF.');
      this.log.warn({ err: e }, 'pdf failed');
      throw new PdfError('pdf_failed', `The browser could not make the PDF: ${(e as Error).message}`);
    } finally {
      clearTimeout(timer);
      await browser?.close().catch(() => browser?.process()?.kill('SIGKILL'));
      await fsp.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
  }
}
