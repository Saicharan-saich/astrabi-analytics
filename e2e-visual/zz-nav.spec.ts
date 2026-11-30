import { test } from '@playwright/test';
import { boot } from './boot';
for (const theme of ['light', 'dark'] as const) test(`nav ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 950 });
    await boot(page, theme, 'DASHBOARD');
    await page.waitForTimeout(2500);
    await page.mouse.move(900, 400);
    const tag = process.env.NAVTAG || 'before';
    await page.screenshot({ path: `/home/claude/work/nav-${tag}-${theme}.png`, clip: { x: 0, y: 0, width: 320, height: 950 } });
});
