import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// The swap curtain runs against a real DOM: the next revision re-renders the tree twice while it
// hydrates and auto-scrolls its timeline to the bottom, as VerdantUI does after a hot swap.
const PAGE = `<!doctype html><html><body><div id="root"></div></body></html>`;

function renderTree(root: HTMLElement): void {
  root.innerHTML =
    '<div data-testid="messaging-timeline" style="height:200px;overflow:auto">' +
    Array.from({ length: 40 }, (_, i) => `<p style="height:40px;margin:0">note ${i}</p>`).join('') +
    '</div><textarea placeholder="Write a private note to yourself…"></textarea>';
}

interface BrowserPage {
  setContent(html: string): Promise<void>;
  addScriptTag(opts: { content: string }): Promise<unknown>;
  evaluate(expression: string): Promise<unknown>;
}
interface Chromium {
  launch(): Promise<{ newPage(): Promise<BrowserPage>; close(): Promise<void> }>;
}

describe('live swap continuity', () => {
  it('keeps the caret, the selection and the timeline offset across a re-rendering swap', async () => {
    let chromium: Chromium;
    try {
      ({ chromium } = createRequire(import.meta.url)('playwright') as { chromium: Chromium });
    } catch {
      assert.fail('playwright is required for the live swap continuity gate');
    }
    const bundle = await build({
      stdin: {
        contents: `export { createVisualFreezeCurtain } from ${JSON.stringify(
          fileURLToPath(new URL('./verdantLiveUpdater.ts', import.meta.url)),
        )};`,
        resolveDir: fileURLToPath(new URL('.', import.meta.url)),
        loader: 'ts',
      },
      bundle: true,
      format: 'iife',
      globalName: 'VerdantSwap',
      platform: 'browser',
      write: false,
      logLevel: 'silent',
    });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent(PAGE);
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      const result = await page.evaluate(`(async () => {
        const renderTree = ${renderTree.toString()};
        const root = document.getElementById('root');
        renderTree(root);
        const tl = () => root.querySelector('[data-testid="messaging-timeline"]');
        tl().scrollTop = 300;
        const box = root.querySelector('textarea');
        box.value = 'half-written reply';
        box.focus();
        box.setSelectionRange(5, 12);
        const curtain = VerdantSwap.createVisualFreezeCurtain(root);
        const frozen = document.querySelector('[data-verdant-swap-curtain]');
        const frozenValue = frozen && frozen.querySelector('textarea').value;
        root.innerHTML = '';
        renderTree(root);
        root.querySelector('textarea').value = 'half-written reply';
        curtain.releaseAfterPaint();
        await new Promise((r) => setTimeout(r, 40));
        renderTree(root);
        root.querySelector('textarea').value = 'half-written reply';
        // The re-rendered workspace auto-scrolls once its events arrive, after the curtain
        // already put the offset back.
        await new Promise((r) => setTimeout(r, 60));
        tl().scrollTop = tl().scrollHeight;
        await new Promise((r) => setTimeout(r, 2000));
        const a = document.activeElement;
        return {
          frozenValue,
          curtainGone: !document.querySelector('[data-verdant-swap-curtain]'),
          focused: a && a.tagName,
          selection: a && a.selectionStart + '-' + a.selectionEnd,
          scrollTop: tl().scrollTop,
        };
      })()`);
      assert.deepEqual(result, {
        frozenValue: 'half-written reply',
        curtainGone: true,
        focused: 'TEXTAREA',
        selection: '5-12',
        scrollTop: 300,
      });
    } finally {
      await browser.close();
    }
  });
});
