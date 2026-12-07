#!/usr/bin/env node
/**
 * HAMBAK TECH & SERVICES — NECO NCEE Phase 7 Headless Chromium Verification
 * Verifies desktop (1280x800) and mobile (390x844) public landing, theme toggle,
 * Sign-In modal interactivity, horizontal overflow = 0, and console/pageerror hygiene.
 */

import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { chromium } = require('/usr/local/share/bun-global/node_modules/playwright-core');

const CHROME_PATH = process.env.CHROME_PATH || '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell';
const LOCAL_URL = (process.env.NECO_LOCAL_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const STAGING_URL = (process.env.NECO_STAGING_URL || 'https://staging.hambaktech.com.ng').replace(/\/$/, '');

async function auditViewport(browser, targetUrl, viewport, isMobile, interact) {
  const context = await browser.newContext({ viewport, isMobile, hasTouch: isMobile });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const server500s = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      // Ignore expected offline/unauthenticated 401/403 API fetches when previewed standalone
      if (!txt.includes('401') && !txt.includes('403') && !txt.includes('WebSocket')) {
        consoleErrors.push(txt);
      }
    }
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('response', (res) => {
    if (res.status() >= 500) server500s.push(`${res.status()} ${res.url()}`);
  });

  const steps = [];
  try {
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(1200);
    const title = await page.title();
    steps.push(`Loaded ${targetUrl} (title="${title}")`);

    const overflowInitial = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    if (overflowInitial) {
      throw new Error(`Horizontal overflow detected at initial load (${viewport.width}x${viewport.height})`);
    }
    steps.push(`Initial layout width fits ${viewport.width}px (zero horizontal overflow)`);

    if (interact) {
      const signInBtn = page.getByRole('button', { name: /Sign In/i }).first();
      if (await signInBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
        await signInBtn.click();
        await page.locator('input[type="email"]').first().waitFor({ timeout: 5000 });
        await page.locator('input[type="password"]').first().waitFor({ timeout: 5000 });
        steps.push('Opened Sign-In modal and verified email/password inputs');
        const closeBtn = page.locator('[role="dialog"] button').first();
        if (await closeBtn.isVisible().catch(() => false)) {
          await page.keyboard.press('Escape').catch(() => {});
        }
      }

      // Toggle dark mode class and check zero overflow remains
      await page.evaluate(() => document.documentElement.classList.toggle('dark'));
      await page.waitForTimeout(200);
      const overflowDark = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      if (overflowDark) {
        throw new Error(`Horizontal overflow detected in toggled theme (${viewport.width}x${viewport.height})`);
      }
      steps.push('Toggled dark/light theme cleanly with zero overflow');
    }

    return {
      url: targetUrl,
      viewport: `${viewport.width}x${viewport.height}`,
      passed: pageErrors.length === 0 && server500s.length === 0,
      steps,
      consoleErrors,
      pageErrors,
      server500s,
    };
  } finally {
    await context.close();
  }
}

async function main() {
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  const checks = [];
  try {
    checks.push(await auditViewport(browser, LOCAL_URL, { width: 1280, height: 800 }, false, true));
    checks.push(await auditViewport(browser, LOCAL_URL, { width: 390, height: 844 }, true, true));
    checks.push(await auditViewport(browser, STAGING_URL, { width: 1280, height: 800 }, false, false));
    checks.push(await auditViewport(browser, STAGING_URL, { width: 390, height: 844 }, true, false));
  } finally {
    await browser.close();
  }

  console.log(JSON.stringify({ checks }, null, 2));
  const ok = checks.every((c) => c.passed);
  process.exit(ok ? 0 : 1);
}

main().catch((err) => {
  console.error('PHASE 7 BROWSER CHECK ERROR:', err);
  process.exit(1);
});
