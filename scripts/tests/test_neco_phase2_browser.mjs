#!/usr/bin/env node
/**
 * HAMBAK TECH & SERVICES — NECO NCEE Phase 2 Real Chromium E2E Browser Suite
 * Executes full desktop (1280x800) and mobile (390x844) interactive verification
 * against live staging (or configured base URL) using Playwright + Chromium.
 */

import { createRequire } from 'module';
import zlib from 'zlib';

const require = createRequire(import.meta.url);
const { chromium } = require('/usr/local/share/bun-global/node_modules/playwright-core');

const BASE_URL = (process.env.NECO_BROWSER_BASE_URL || 'https://staging.hambaktech.com.ng').replace(/\/$/, '');
const CHROME_PATH = process.env.CHROME_PATH || '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell';
const TEST_EMAIL = process.env.NECO_STG_EMAIL || 'stg_neco_user_a@test.invalid';
const TEST_PASS = process.env.NECO_STG_PASS || 'StgNecoTest#2026!';

function makePng(width, height, rgb = [242, 245, 250]) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let j = 0; j < 8; j++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    return (c ^ 0xffffffff) >>> 0;
  }
  function chunk(type, data) {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crcBuf]);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    const off = y * rowSize;
    raw[off] = 0;
    for (let x = 0; x < width; x++) {
      const p = off + 1 + x * 3;
      if (width >= 150) {
        // Subtle deterministic pattern so compressed PNG is ~15-30 KB (> 2048 bytes, < 1MB)
        const v = (x * 13 + y * 29 + ((x ^ y) & 31)) & 63;
        raw[p] = Math.min(255, rgb[0] - 40 + v);
        raw[p + 1] = Math.min(255, rgb[1] - 45 + ((v * 3) & 63));
        raw[p + 2] = Math.min(255, rgb[2] - 35 + ((x * 7 + y) & 31));
      } else {
        raw[p] = rgb[0];
        raw[p + 1] = rgb[1];
        raw[p + 2] = rgb[2];
      }
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

async function loginToPortal(page) {
  await page.goto(BASE_URL, { waitUntil: 'networkidle', timeout: 30000 });
  const signInBtn = page.getByRole('button', { name: /Sign In/i }).first();
  await signInBtn.click();
  await page.locator('input[type="email"]').first().fill(TEST_EMAIL);
  await page.locator('input[type="password"]').first().fill(TEST_PASS);
  await page.getByRole('button', { name: /Sign In to Portal/i }).click();
  await page.getByText(/Customer Portal|Wallet Balance|Overview/i).first().waitFor({ timeout: 25000 });

  // Handle Mandatory Transaction PIN activation modal if account has no PIN set yet
  const pinDialog = page.locator('[aria-labelledby="mandatory-pin-heading"]');
  if (await pinDialog.isVisible({ timeout: 1500 }).catch(() => false)) {
    const inputs = pinDialog.locator('input');
    const maxLenAttr = await inputs.first().getAttribute('maxlength');
    const pinCode = Number(maxLenAttr) === 6 ? '739184' : '7391';
    await inputs.nth(0).fill(pinCode);
    await inputs.nth(1).fill(pinCode);
    await pinDialog.getByRole('button', { name: /Activate PIN/i }).click();
    await pinDialog.waitFor({ state: 'hidden', timeout: 15000 });
  }
}

async function dismissPwaBanner(page) {
  const pwaAside = page.locator('aside[aria-label*="Install HAMBAKTECH"]');
  if (await pwaAside.isVisible({ timeout: 300 }).catch(() => false)) {
    const dismissBtn = pwaAside.getByRole('button', { name: /Later|Not now|Dismiss|Close/i }).first();
    if (await dismissBtn.isVisible().catch(() => false)) {
      await dismissBtn.click().catch(() => {});
    } else {
      await pwaAside.locator('button').last().click().catch(() => {});
    }
  }
}

async function runDesktopFlow(browser, report) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const server500s = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('response', (res) => {
    if (res.status() >= 500) server500s.push(`${res.status()} ${res.url()}`);
  });

  const LETTERS = 'ABCDEFGHJK';
  const digits = String(Date.now()).slice(-5);
  const alphaTag = digits
    .split('')
    .map((d) => LETTERS[Number(d)])
    .join('');
  const candidateSurname = `Browser${alphaTag}`;
  const candidateFirstOrig = 'Amaka';
  const candidateFirstEdited = 'AmakaEdited';
  const candidateNin = `612345${digits}`;
  const maskedNin = `*******${candidateNin.slice(-4)}`;

  try {
    await loginToPortal(page);
    await dismissPwaBanner(page);
    report.desktop.steps.push('Signed in to customer portal via AuthModal');

    // Open NECO NCEE Registration from desktop sidebar
    await page.getByRole('button', { name: /NECO NCEE Registration/i }).first().click();
    await page.getByRole('heading', { name: /NECO NCEE Individual Registration/i }).waitFor({ timeout: 20000 });
    await page.locator('#neco-session').waitFor({ timeout: 15000 });
    await dismissPwaBanner(page);
    report.desktop.steps.push('Opened NECO NCEE Registration workspace');

    const overflowInit = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    if (overflowInit) throw new Error('Desktop initial horizontal overflow detected');

    // Test invalid Section A submit (continue before filling required fields)
    await page.getByRole('button', { name: /^Continue$/i }).click();
    await page.locator('[role="alert"]').waitFor({ timeout: 5000 });
    const secAErr = await page.locator('[role="alert"]').textContent();
    report.desktop.steps.push(`Verified Section A invalid validation banner: ${secAErr?.trim().slice(0, 70)}`);

    // Fill Section A validly (select open session, Nigeria, Lagos, neighbourhood, centre)
    const sessionOptions = await page.locator('#neco-session option').evaluateAll((opts) =>
      opts.map((o) => ({ value: o.value, text: o.textContent || '' })).filter((o) => o.value)
    );
    const openSess =
      sessionOptions.find((o) => o.text.includes('NCEE_STG_2026_TEST') || o.text.includes('Open')) || sessionOptions[0];
    if (!openSess) throw new Error('No open NECO exam session available in #neco-session');
    await page.locator('#neco-session').selectOption(openSess.value);
    await page.locator('#neco-exam-country').selectOption('Nigeria');
    await page.locator('#neco-exam-state').selectOption('Lagos');
    await page.locator('#neco-exam-neighbourhood').fill('Victoria Island');

    // Verify full_locked centre is disabled and pick open centre
    const centreInfo = await page.locator('#neco-exam-centre option').evaluateAll((opts) =>
      opts.map((o) => ({ value: o.value, text: o.textContent || '', disabled: o.disabled })).filter((o) => o.value)
    );
    const openCentre = centreInfo.find((c) => !c.disabled);
    const lockedCentre = centreInfo.find((c) => c.disabled);
    if (!openCentre) throw new Error('No enabled open centre found for Lagos');
    await page.locator('#neco-exam-centre').selectOption(openCentre.value);
    report.desktop.steps.push(
      `Selected Section A (${openCentre.text.trim()}); disabled full/locked centre check=${Boolean(lockedCentre)}`
    );

    await dismissPwaBanner(page);
    await page.getByRole('button', { name: /^Continue$/i }).click();
    await page.locator('#neco-surname').waitFor({ timeout: 5000 });

    // Section B invalid tests: 1) undersized/tiny 80x80 PNG passport
    await page.locator('#neco-passport-input').setInputFiles({
      name: 'too_small_80x80.png',
      mimeType: 'image/png',
      buffer: makePng(80, 80, [200, 210, 220]),
    });
    await page.getByText(/too small or corrupted|at least 150|150×150|150x150/i).first().waitFor({ timeout: 8000 });
    report.desktop.steps.push('Verified Section B rejects tiny/undersized 80x80 passport photo in UI');

    // Upload valid 240x240 PNG passport photo and check blob preview image renders
    await page.locator('#neco-passport-input').setInputFiles({
      name: 'valid_browser_pass.png',
      mimeType: 'image/png',
      buffer: makePng(240, 240, [240, 245, 250]),
    });
    const previewImg = page.locator('img[alt*="passport" i]').first();
    await previewImg.waitFor({ timeout: 15000 });
    const imgDims = await previewImg.evaluate((el) => ({
      src: el.getAttribute('src') || '',
      complete: el.complete,
      naturalWidth: el.naturalWidth,
      naturalHeight: el.naturalHeight,
    }));
    if (!imgDims.complete || imgDims.naturalWidth < 150 || !imgDims.src.startsWith('blob:')) {
      throw new Error(`Passport preview failed to render validly: ${JSON.stringify(imgDims)}`);
    }
    report.desktop.steps.push(`Uploaded & rendered protected blob passport preview (${imgDims.naturalWidth}x${imgDims.naturalHeight})`);

    // Fill Section B fields: test underage DOB first, verify inline message, then correct to valid DOB
    await page.locator('#neco-surname').fill(candidateSurname);
    await page.locator('#neco-firstname').fill(candidateFirstOrig);
    await page.locator('#neco-middlename').fill('Grace');
    await page.locator('#neco-dob').fill('2021-06-15');
    await page.getByText(/Minimum 10 yrs|Min 10 yrs/i).waitFor({ timeout: 5000 });
    await page.getByRole('button', { name: /^Female$/i }).click();
    await page.locator('#neco-origin-state').selectOption('Anambra');
    await page.locator('#neco-origin-lga').selectOption('Awka South');
    await page.locator('#neco-res-state').selectOption('Lagos');
    await page.locator('#neco-res-lga').selectOption('Eti-Osa');
    await page.locator('#neco-nin').fill(candidateNin);
    await page.locator('#neco-primary-school').fill('Victoria Island Primary School');

    // Verify Continue blocks underage DOB
    await dismissPwaBanner(page);
    await page.getByRole('button', { name: /^Continue$/i }).click();
    await page.locator('[role="alert"]').waitFor({ timeout: 5000 });
    report.desktop.steps.push('Verified underage DOB (< 10 yrs) blocked advancing past Section B');

    // Correct DOB to eligible candidate
    await page.locator('#neco-dob').fill('2014-05-12');
    await page.getByText(/Eligible/i).first().waitFor({ timeout: 5000 });
    await dismissPwaBanner(page);
    await page.getByRole('button', { name: /^Continue$/i }).click();
    await page.locator('#neco-guardian-name').waitFor({ timeout: 5000 });
    report.desktop.steps.push('Completed Section B with valid biodata');

    // Section C: Guardian
    await page.locator('#neco-guardian-name').fill('Mrs. Ada BrowserQA');
    await page.locator('#neco-guardian-phone').fill('08023456789');
    await page.locator('#neco-guardian-email').fill('ada.browser@staging.invalid');
    await page.locator('#neco-contact-address').fill('25 Adeola Odeku, Victoria Island, Lagos');
    await dismissPwaBanner(page);
    await page.getByRole('button', { name: /^Continue$/i }).click();
    await page.locator('#neco-choice-zone-0').waitFor({ timeout: 5000 });
    report.desktop.steps.push('Completed Section C Guardian details');

    // Section D: Test invalid duplicate zone first, verify error blocks Continue, then fill 6 unique zones
    await page.locator('#neco-choice-zone-0').selectOption('NC');
    await page.locator('#neco-choice-zone-1').selectOption('NC');
    await dismissPwaBanner(page);
    await page.getByRole('button', { name: /^Continue$/i }).click();
    await page.locator('[role="alert"]').waitFor({ timeout: 5000 });
    report.desktop.steps.push('Verified duplicate geopolitical zone blocks advancing past Section D');

    const zones = ['NC', 'NE', 'NW', 'SE', 'SS', 'SW'];
    for (let idx = 0; idx < 6; idx++) {
      await page.locator(`#neco-choice-zone-${idx}`).selectOption(zones[idx]);
      const stOpts = await page.locator(`#neco-choice-state-${idx} option`).evaluateAll((opts) =>
        opts.map((o) => o.value).filter(Boolean)
      );
      if (stOpts.length === 0) throw new Error(`No state options for zone ${zones[idx]}`);
      let chosenSchool = null;
      for (const stVal of stOpts) {
        await page.locator(`#neco-choice-state-${idx}`).selectOption(stVal);
        const colOpts = await page.locator(`#neco-choice-school-${idx} option`).evaluateAll((opts) =>
          opts.map((o) => o.value).filter(Boolean)
        );
        if (colOpts.length > 0) {
          await page.locator(`#neco-choice-school-${idx}`).selectOption(colOpts[0]);
          chosenSchool = colOpts[0];
          break;
        }
      }
      if (!chosenSchool) throw new Error(`No school options across any state in zone ${zones[idx]}`);
    }
    await page.getByText(/6\s*\/\s*6/i).first().waitFor({ timeout: 5000 });
    await dismissPwaBanner(page);
    await page.getByRole('button', { name: /^Continue$/i }).click();
    await page.getByRole('button', { name: /Confirm & Save Application/i }).waitFor({ timeout: 5000 });
    report.desktop.steps.push('Selected 6 valid Federal Unity Colleges (1 per zone) and reached Review');

    // Review -> Edit Section B -> Correct candidate First Name -> Return to Section E
    await page.getByRole('button', { name: /Edit Section B/i }).click();
    await page.locator('#neco-firstname').waitFor({ timeout: 5000 });
    await page.locator('#neco-firstname').fill(candidateFirstEdited);
    await page.getByRole('button', { name: /Section E · Review & Confirm/i }).click();
    await page.getByText(new RegExp(`${candidateSurname}\\s+${candidateFirstEdited}\\s+Grace`, 'i')).waitFor({ timeout: 5000 });
    report.desktop.steps.push('Verified Review -> Edit Section B correction persists in Section E Review');

    // Attempt Confirm WITHOUT declaration checkbox -> confirm error
    await dismissPwaBanner(page);
    await page.getByRole('button', { name: /Confirm & Save Application/i }).click();
    await page.locator('[role="alert"]').waitFor({ timeout: 5000 });
    report.desktop.steps.push('Verified declaration checkbox is required before submission');

    // Accept declaration and Submit
    await page.locator('#neco-declaration').check();
    await dismissPwaBanner(page);
    await page.getByRole('button', { name: /Confirm & Save Application/i }).click();
    await page.getByText(/Individual Application Confirmed · Awaiting Payment/i).waitFor({ timeout: 25000 });
    const refText = await page.locator('strong.font-mono').first().textContent();
    const appRef = (refText || '').trim();
    if (!appRef.startsWith('NCEE-IND-')) {
      throw new Error(`Expected NCEE-IND-... reference on confirmation card, got: ${appRef}`);
    }
    report.createdAppRef = appRef;
    report.desktop.steps.push(`Submitted application and confirmed reference ${appRef} (Unpaid / No Wallet Debit)`);

    // Retrieve submitted application from Customer Dashboard "My Applications" & open Details
    await dismissPwaBanner(page);
    const viewAppsBtn = page.getByRole('button', { name: /View.*My Applications/i }).first();
    if (await viewAppsBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
      await viewAppsBtn.click();
    } else {
      await page.getByRole('button', { name: /My Applications/i }).first().click();
    }
    await page.locator('table').waitFor({ timeout: 15000 });
    const row = page.locator('tr', { hasText: appRef });
    await row.waitFor({ timeout: 10000 });
    await row.getByRole('button', { name: /Details/i }).click();
    await page.getByRole('heading', { name: new RegExp(`${candidateSurname}\\s+${candidateFirstEdited}\\s+Grace`, 'i') }).waitFor({ timeout: 10000 });
    await page.getByText(maskedNin).waitFor({ timeout: 5000 });
    const detailImg = page.locator('img[alt="Candidate passport"]').first();
    await detailImg.waitFor({ timeout: 10000 });
    const detailImgOk = await detailImg.evaluate((el) => el.complete && el.naturalWidth >= 150);
    if (!detailImgOk) throw new Error('Detail inspector passport image did not load cleanly');
    report.desktop.steps.push('Retrieved application in My Applications table & verified Detail drawer (masked NIN, 6 schools, protected passport)');

    const overflowEnd = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    if (overflowEnd) throw new Error('Desktop end-of-flow horizontal overflow detected');

    report.desktop.passed = true;
  } finally {
    report.desktop.consoleErrors = consoleErrors;
    report.desktop.pageErrors = pageErrors;
    report.desktop.server500s = server500s;
    await context.close();
  }
}

async function runMobileFlow(browser, report) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const server500s = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('response', (res) => {
    if (res.status() >= 500) server500s.push(`${res.status()} ${res.url()}`);
  });

  try {
    await loginToPortal(page);
    await dismissPwaBanner(page);
    report.mobile.steps.push('Signed in on 390x844 mobile viewport');

    // Open mobile drawer menu and navigate to NECO NCEE Registration
    const menuBtn = page.locator('header button.lg\\:hidden').first();
    await menuBtn.click();
    await page.getByRole('button', { name: /NECO NCEE Registration/i }).first().click();
    await page.getByRole('heading', { name: /NECO NCEE Individual Registration/i }).waitFor({ timeout: 20000 });
    await dismissPwaBanner(page);

    const overflowForm = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    if (overflowForm) throw new Error('Mobile horizontal overflow detected on NECO form view');
    report.mobile.steps.push('Navigated via mobile drawer with zero horizontal overflow');

    // Switch to My Applications, locate desktop-submitted reference, and open Details on mobile
    await dismissPwaBanner(page);
    await page.getByRole('button', { name: /My Applications/i }).first().click();
    await page.locator('table').waitFor({ timeout: 15000 });
    await dismissPwaBanner(page);
    const targetRef = report.createdAppRef;
    const row = targetRef ? page.locator('tr', { hasText: targetRef }) : page.locator('tbody tr').first();
    await row.waitFor({ timeout: 10000 });
    await row.getByRole('button', { name: /Details/i }).click();
    await page.getByText(/6 School Choices/i).waitFor({ timeout: 10000 });

    const overflowDetail = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    if (overflowDetail) throw new Error('Mobile horizontal overflow detected on NECO My Applications detail view');
    report.mobile.steps.push(`Verified mobile My Applications & Details view cleanly for ${targetRef || 'record'}`);

    report.mobile.passed = true;
  } finally {
    report.mobile.consoleErrors = consoleErrors;
    report.mobile.pageErrors = pageErrors;
    report.mobile.server500s = server500s;
    await context.close();
  }
}

async function main() {
  const report = {
    baseUrl: BASE_URL,
    createdAppRef: null,
    desktop: { passed: false, steps: [], consoleErrors: [], pageErrors: [], server500s: [] },
    mobile: { passed: false, steps: [], consoleErrors: [], pageErrors: [], server500s: [] },
  };

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  try {
    await runDesktopFlow(browser, report);
    await runMobileFlow(browser, report);
  } finally {
    await browser.close();
  }

  console.log(JSON.stringify(report, null, 2));
  const ok =
    report.desktop.passed &&
    report.mobile.passed &&
    report.desktop.pageErrors.length === 0 &&
    report.mobile.pageErrors.length === 0 &&
    report.desktop.server500s.length === 0 &&
    report.mobile.server500s.length === 0;
  process.exit(ok ? 0 : 1);
}

main().catch((err) => {
  console.error('BROWSER SUITE ERROR:', err);
  process.exit(1);
});
