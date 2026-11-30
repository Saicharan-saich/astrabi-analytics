import { expect, test, type Page } from '@playwright/test';
import path from 'path';

import { boot, shoot, OUT, openNavGroups } from './boot';

/** Click across a chart until a mark is hit and the explore menu opens. */
async function openExploreMenu(page: Page, canvas: ReturnType<Page['locator']>) {
    if (!(await canvas.isVisible().catch(() => false))) return false;
    const box = await canvas.boundingBox();
    if (!box) return false;
    const menu = page.locator('.qi-explore-menu');
    for (const fy of [0.75, 0.6, 0.45, 0.85, 0.3]) {
        for (const fx of [0.2, 0.35, 0.5, 0.65, 0.8]) {
            await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
            if (await menu.isVisible().catch(() => false)) return true;
        }
    }
    return false;
}

for (const theme of ['light', 'dark'] as const) {
    test(`first steps without data ${theme}`, async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width: 1440, height: 900 });
        await boot(page, theme, 'AI_SQL', { noData: true });
        const noData = page.getByRole('region', { name: /no data yet/ }).first();
        await noData.waitFor({ timeout: 20000 });
        await expect(noData).toContainText('AI SQL needs some data first');
        await shoot(page, `05-no-data-ai-sql-${theme}`);
        // From any empty screen, the sample data is one click away and ends in the "ready" pop-up.
        await noData.getByRole('button', { name: 'Try it with sample data' }).click();
        const ready = page.getByRole('dialog', { name: /ready for analysis/ });
        await ready.waitFor({ timeout: 60000 });
        await expect(ready).toContainText('What we did');
        await shoot(page, `06-sample-ready-${theme}`);
        await ready.getByRole('button', { name: 'View data changes' }).click();
        await expect(ready).toBeHidden();
        await expect(page.getByRole('tab', { name: 'Cleaning', exact: true })).toHaveAttribute('aria-selected', 'true');
        await shoot(page, `07-sample-changes-${theme}`);
    });

    test(`overview follow-ups go deeper ${theme}`, async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width: 1440, height: 1100 });
        await boot(page, theme, 'AI_SQL');
        const box = page.getByLabel('Ask a question about your data');
        await box.waitFor({ timeout: 20000 });
        const ask = async (question: string) => {
            await box.fill(question);
            await box.press('Enter');
            await page.locator('.qi-chat-thinking').waitFor({ state: 'detached', timeout: 30000 }).catch(() => {});
            await page.waitForTimeout(1200);
        };
        await ask('Summarise my data');
        await expect(page.locator('.qi-chat-row').last()).toContainText('Overview of');
        // Asked again: a level deeper, on this computer, never the same overview.
        await ask('Tell me more');
        const second = page.locator('.qi-chat-row').last();
        await expect(second).toContainText(/A closer look at|That is everything that stands out/);
        await expect(second).not.toContainText('Overview of');
        await shoot(page, `09-overview-deeper-${theme}`);
        await ask('What else?');
        await expect(page.locator('.qi-chat-row').last()).toContainText(/Digging further into|That is everything that stands out/);
    });

    test(`cleaning is for admins only ${theme}`, async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width: 1440, height: 900 });
        await boot(page, theme, 'AI_SQL', { noData: true, role: 'contributor' });
        const noData = page.getByRole('region', { name: /no data yet/ }).first();
        await noData.waitFor({ timeout: 20000 });
        await noData.getByRole('button', { name: 'Try it with sample data' }).click();
        const ready = page.getByRole('dialog', { name: /ready for analysis/ });
        await ready.waitFor({ timeout: 60000 });
        // No way into the cleaning from the pop-up...
        await expect(ready.getByRole('button', { name: 'View data changes' })).toHaveCount(0);
        await ready.getByRole('button', { name: 'Close' }).click();
        // ...or from the workspace.
        await page.getByRole('button', { name: 'Dataset Workspace', exact: true }).first().click();
        const tabs = page.getByRole('tablist', { name: 'Dataset workspace' });
        await expect(tabs.getByRole('tab', { name: 'Overview', exact: true })).toBeVisible();
        await expect(tabs.getByRole('tab', { name: 'Columns', exact: true })).toBeVisible();
        await expect(tabs.getByRole('tab', { name: 'Cleaning', exact: true })).toHaveCount(0);
        await expect(page.getByRole('button', { name: /See what was checked|Review and decide/ })).toHaveCount(0);
        await shoot(page, `08-contributor-workspace-${theme}`);
    });

    test(`dashboard ${theme}`, async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 1700 });
        await boot(page, theme, 'DASHBOARD');
        await shoot(page, `10-dashboard-${theme}`);
        const cards = page.locator('.react-grid-item');
        const count = await cards.count();
        for (let i = 0; i < count; i++) {
            await cards.nth(i).screenshot({ path: path.join(OUT, `11-card-${i + 1}-${theme}.png`) }).catch(() => {});
        }
        // Click a bar on a card: cross-filter the whole dashboard.
        for (let i = 0; i < count; i++) {
            if (await openExploreMenu(page, cards.nth(i).locator('canvas').first())) {
                await page.waitForTimeout(300);
                await page.screenshot({ path: path.join(OUT, `16-dashboard-click-menu-${theme}.png`) });
                const filter = page.locator('.qi-explore-menu [role="menuitem"]').filter({ hasText: 'Filter dashboard to' }).first();
                if (await filter.isVisible().catch(() => false)) {
                    await filter.click();
                    await page.waitForTimeout(2500);
                    await shoot(page, `17-dashboard-cross-filtered-${theme}`);
                }
                break;
            }
        }
    });

    test(`chart gallery ${theme}`, async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 3000 });
        await boot(page, theme, 'DASHBOARD');
        const tab = page.getByRole('button', { name: /^Chart gallery/ }).first();
        if (await tab.isVisible().catch(() => false)) await tab.click();
        await page.waitForTimeout(3500); // cards re-run and the map loads its shapes
        await shoot(page, `12-gallery-${theme}`);
        const cards = page.locator('.react-grid-item');
        const count = await cards.count();
        for (let i = 0; i < count; i++) {
            await cards.nth(i).screenshot({ path: path.join(OUT, `13-gallery-card-${String(i + 1).padStart(2, '0')}-${theme}.png`) }).catch(() => {});
        }
    });

    test(`auto analysis ${theme}`, async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width: 1440, height: 3400 });
        await boot(page, theme, 'DASHBOARD');
        const nav = async (label: string) => {
            let button = page.getByRole('button', { name: label, exact: true }).first();
            if (!(await button.isVisible().catch(() => false))) {
                const toggle = page.getByRole('button', { name: 'Open navigation', exact: true });
                if (await toggle.isVisible().catch(() => false)) await toggle.click();
                button = page.getByRole('button', { name: label, exact: true }).first();
            }
            if (!(await button.isVisible().catch(() => false))) { await openNavGroups(page); button = page.getByRole('button', { name: label, exact: true }).first(); }
            if (await button.isVisible().catch(() => false)) { await button.click(); return true; }
            return false;
        };
        if (await nav('Discover')) {
            await page.getByText('What the data says').first().waitFor({ timeout: 20_000 }).catch(() => {});
            await shoot(page, `14-discover-report-${theme}`);
            const build = page.getByRole('button', { name: /Build dashboard from this/ }).first();
            if (await build.isVisible().catch(() => false)) {
                await build.click();
                await page.waitForTimeout(3500);
                await shoot(page, `15-auto-dashboard-${theme}`);
            }
        }
    });

    test(`builder: ask in your own words ${theme}`, async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width: 1440, height: 950 });
        await boot(page, theme, 'DASHBOARD');
        let nav = page.getByRole('button', { name: 'Question Builder', exact: true }).first();
        if (!(await nav.isVisible().catch(() => false))) {
            await page.getByRole('button', { name: 'Open navigation', exact: true }).click().catch(() => {});
            nav = page.getByRole('button', { name: 'Question Builder', exact: true }).first();
        }
        await nav.click();
        const ask = page.getByRole('region', { name: 'Ask in your own words' });
        // Examples appear while the box is in use.
        await ask.getByLabel('Ask in your own words').focus();
        await expect(ask.getByLabel('Examples')).toBeVisible();
        await ask.getByLabel('Ask in your own words').fill('top 5 products by profit in 2025');
        await ask.getByLabel('Ask in your own words').press('Enter');
        const read = ask.getByRole('status');
        await expect(read).toContainText('total profit');
        await expect(read).toContainText('by product');
        await expect(read).toContainText('top 5');
        await expect(read).toContainText('2025');
        // The builder's own controls and the answer follow.
        await expect(page.locator('.qi-builder-headline-title')).toContainText(/top 5 products by total profit/i, { timeout: 20000 });
        await shoot(page, `07-builder-ask-${theme}`);
        // The figures are checked again from the cleaned rows, and agree.
        await expect(page.getByText(/Check failed/)).toHaveCount(0);
        // Keep it: saved questions and recent ones are one click away.
        const shelf = page.getByRole('region', { name: 'Your questions' });
        await shelf.getByRole('button', { name: 'Save this question' }).click();
        await shelf.getByLabel('Question name').fill('Best sellers 2025');
        await shelf.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(shelf.getByRole('region', { name: 'My questions' })).toContainText('Best sellers 2025');
        await shoot(page, `07-builder-saved-${theme}`);
        await shelf.getByRole('button', { name: /^Recent/ }).click();
        await expect(shelf.getByRole('region', { name: 'Recent questions' })).toContainText(/top 5 products by total profit/i);
        // Words it cannot place are said, never guessed.
        await ask.getByLabel('Ask in your own words').fill('revenue by zebra');
        await ask.getByLabel('Ask in your own words').press('Enter');
        await expect(read).toContainText('Not used: “zebra”');
    });

    test(`builder: the AI sets up a comparison ${theme}`, async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width: 1440, height: 950 });
        let sent = '';
        await boot(page, theme, 'DASHBOARD', {
            api: (pathname, _method, body) => {
                if (!pathname.endsWith('/llm/chat')) return undefined;
                sent = body || '';
                return { model: 'anthropic/claude', choices: [{ message: { content: JSON.stringify({
                    metric: 'revenue', aggregation: 'SUM', dimension: 'day', timeFilter: 'this_month', comparison: 'previous_period', comparisonGrain: 'month', sort: 'oldest',
                    reading: 'This month so far next to the same days last month.',
                }) } }] };
            },
        });
        let nav = page.getByRole('button', { name: 'Question Builder', exact: true }).first();
        if (!(await nav.isVisible().catch(() => false))) {
            await page.getByRole('button', { name: 'Open navigation', exact: true }).click().catch(() => {});
            nav = page.getByRole('button', { name: 'Question Builder', exact: true }).first();
        }
        await nav.click();
        const ask = page.getByRole('region', { name: 'Ask in your own words' });
        await ask.getByLabel('Ask in your own words').fill('compare this and last month sales');
        await ask.getByLabel('Ask in your own words').press('Enter');
        const read = ask.getByRole('status');
        await expect(read).toContainText('Set up:', { timeout: 20000 });
        await expect(read).toContainText('total revenue');
        await expect(read).toContainText('by day');
        await expect(read).toContainText('this month so far');
        await expect(read).toContainText('next to the month before');
        // The AI saw the question and column names, never the rows.
        expect(sent).toContain('compare this and last month sales');
        expect(sent).not.toContain('ORD-10');
        // Both months on one chart, and the change in words.
        await expect(page.locator('.qi-builder-headline-finding')).toContainText(/In total: [\d,.]+ against [\d,.]+ in the same days of the month before \([+−]\d/, { timeout: 20000 });
        await shoot(page, `07-builder-ai-compare-${theme}`);
    });

    test(`full screen charts ${theme}`, async ({ page }) => {
        test.setTimeout(150_000);
        await page.setViewportSize({ width: 1440, height: 950 });
        await boot(page, theme, 'DASHBOARD');
        // A dashboard card opens full screen; ← → step through the cards; Table shows its rows.
        const card = page.locator('.qi-dash-card').first();
        await card.hover();
        await card.getByRole('button', { name: /full screen$/ }).click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        await expect(dialog.getByText(/^1 of \d+$/)).toBeVisible();
        await expect(dialog.locator('canvas').first()).toBeVisible();
        await page.waitForTimeout(700);
        await shoot(page, `08-full-screen-card-${theme}`);
        await page.keyboard.press('ArrowRight');
        await expect(dialog.getByText(/^2 of \d+$/)).toBeVisible();
        await dialog.getByRole('button', { name: 'Table', exact: true }).click();
        await expect(dialog.locator('table tbody tr').first()).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);

        // The builder's chart goes full screen with all its controls.
        let nav = page.getByRole('button', { name: 'Question Builder', exact: true }).first();
        if (!(await nav.isVisible().catch(() => false))) {
            await page.getByRole('button', { name: 'Open navigation', exact: true }).click().catch(() => {});
            nav = page.getByRole('button', { name: 'Question Builder', exact: true }).first();
        }
        await nav.click();
        const ask = page.getByRole('region', { name: 'Ask in your own words' });
        await ask.getByLabel('Ask in your own words').fill('revenue by month');
        await ask.getByLabel('Ask in your own words').press('Enter');
        await expect(page.locator('.qi-builder-headline-title')).toContainText(/revenue by month/i, { timeout: 20000 });
        await page.getByRole('button', { name: 'Full screen', exact: true }).click();
        const full = page.getByRole('dialog', { name: /full screen/ });
        await expect(full).toBeVisible();
        await expect(full.getByRole('button', { name: 'Style', exact: true })).toBeVisible();
        await page.waitForTimeout(700);
        await shoot(page, `08-full-screen-builder-${theme}`);
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible();
    });

    test(`builder: why did it change ${theme}`, async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width: 1440, height: 950 });
        await boot(page, theme, 'DASHBOARD');
        let nav = page.getByRole('button', { name: 'Question Builder', exact: true }).first();
        if (!(await nav.isVisible().catch(() => false))) {
            await page.getByRole('button', { name: 'Open navigation', exact: true }).click().catch(() => {});
            nav = page.getByRole('button', { name: 'Question Builder', exact: true }).first();
        }
        await nav.click();
        const ask = page.getByRole('region', { name: 'Ask in your own words' });
        await ask.getByLabel('Ask in your own words').fill('revenue by month');
        await ask.getByLabel('Ask in your own words').press('Enter');
        await expect(page.locator('.qi-builder-headline-title')).toContainText(/revenue by month/i, { timeout: 20000 });
        const why = page.getByRole('region', { name: 'Why did it change' });
        await why.getByRole('button', { name: 'Why did it change?' }).click();
        const panel = why.getByRole('status');
        await expect(panel).toContainText(/explains it best|Nothing stands out/, { timeout: 20000 });
        // It stays open when the builder's controls settle and re-run the same question.
        await page.waitForTimeout(1500);
        await expect(panel).toContainText(/explains it best|Nothing stands out/);
        await shoot(page, `07-builder-why-${theme}`);
        if (await panel.getByRole('button', { name: /See it over time by/ }).count()) {
            await panel.getByRole('button', { name: /See it over time by/ }).click();
            await expect(page.locator('.qi-builder-headline-title')).toContainText(/revenue by month/i, { timeout: 20000 });
        }
    });

    test(`builder: warnings, next questions and a target ${theme}`, async ({ page }) => {
        test.setTimeout(150_000);
        await page.setViewportSize({ width: 1440, height: 950 });
        await boot(page, theme, 'DASHBOARD');
        let nav = page.getByRole('button', { name: 'Question Builder', exact: true }).first();
        if (!(await nav.isVisible().catch(() => false))) {
            await page.getByRole('button', { name: 'Open navigation', exact: true }).click().catch(() => {});
            nav = page.getByRole('button', { name: 'Question Builder', exact: true }).first();
        }
        await nav.click();
        const ask = page.getByRole('region', { name: 'Ask in your own words' });
        await ask.getByLabel('Ask in your own words').fill('top 3 products by revenue');
        await ask.getByLabel('Ask in your own words').press('Enter');
        const headline = page.locator('.qi-builder-headline-title');
        await expect(headline).toContainText(/top 3 products by total revenue/i, { timeout: 20000 });
        // A top 3 that is a small part of the total says so, and the fix is one click.
        const warnings = page.getByRole('list', { name: 'Before you rely on this' });
        await expect(warnings).toContainText(/These 3 are only \d+% of the total; the other 8 product values make up the rest\./);
        // Next questions follow the answer: the leader, broken down.
        const next = page.getByRole('group', { name: 'Ask next' });
        await expect(next.getByRole('button').first()).toBeVisible();
        await shoot(page, `07-builder-warn-${theme}`);
        await warnings.getByRole('button', { name: 'Show all 11' }).click();
        await expect(headline).not.toContainText(/top 3/i, { timeout: 20000 });
        await expect(page.getByRole('list', { name: 'Before you rely on this' })).toHaveCount(0);
        // A target drawn across the chart, and how each bar stands against it.
        const targets = page.getByRole('region', { name: 'Targets and budgets' });
        await targets.getByRole('button', { name: 'Add a target' }).click();
        await targets.getByLabel('Target value').fill('25000');
        await targets.getByRole('button', { name: 'Draw it' }).click();
        await expect(targets.getByRole('status')).toContainText(/Target 25k: \d+ of 11 at or above the target/);
        await shoot(page, `07-builder-target-${theme}`);
        // The leader's next question runs.
        const first = page.getByRole('group', { name: 'Ask next' }).getByRole('button').first();
        const label = (await first.textContent()) || '';
        await first.click();
        await expect(headline).not.toHaveText(/products by total revenue$/i, { timeout: 20000 });
        expect(label.length).toBeGreaterThan(3);
    });

    test(`formatting ${theme}`, async ({ page }) => {
        await boot(page, theme, 'DASHBOARD');
        let nav = page.getByRole('button', { name: 'Question Builder', exact: true }).first();
        if (!(await nav.isVisible().catch(() => false))) {
            await page.getByRole('button', { name: 'Open navigation', exact: true }).click().catch(() => {});
            nav = page.getByRole('button', { name: 'Question Builder', exact: true }).first();
        }
        await nav.click();
        const dimension = page.locator('.qi-builder-dimension button[aria-haspopup="listbox"]').first();
        await dimension.waitFor();
        // Formatting: near-equal bars with value labels, long names, horizontal bars.
        const stage = page.locator('.qi-visual-stage').first();
        const quick = { timeout: 5000 };
        const chooseChart = async (label: string) => {
            await page.locator('.qi-chart-type-trigger').first().click(quick).catch(() => {});
            await page.getByRole('menuitemradio', { name: label, exact: true }).first().click(quick).catch(() => {});
            // Never leave the menu open over the chart.
            if (await page.locator('.qi-chart-menu').isVisible().catch(() => false)) await page.locator('.qi-chart-type-trigger').first().click(quick).catch(() => {});
            await page.waitForTimeout(1500);
        };
        for (const [field, file] of [['city', '28-format-city'], ['product', '29-format-product']] as const) {
            await dimension.click(quick).catch(() => {});
            await page.getByRole('option', { name: new RegExp(`^${field}$`, 'i') }).first().click(quick).catch(() => {});
            await page.waitForTimeout(2500);
            await chooseChart('Vertical Bar');
            await stage.screenshot({ path: path.join(OUT, `${file}-${theme}.png`), ...quick }).catch(() => {});
        }
        await chooseChart('Horizontal Bar');
        await stage.screenshot({ path: path.join(OUT, `29-format-product-horizontal-${theme}.png`), ...quick }).catch(() => {});
        // The Style panel, then axis titles turned on.
        await chooseChart('Vertical Bar');
        await page.getByRole('button', { name: 'Style', exact: true }).click(quick).catch(() => {});
        await page.waitForTimeout(600);
        await shoot(page, `2A-style-panel-${theme}`);
        const panel = page.locator('.qi-format-panel').first();
        await panel.getByRole('switch', { name: /Axis titles/ }).check({ force: true, ...quick }).catch(() => {});
        await panel.evaluate(element => { element.scrollTop = element.scrollHeight; }).catch(() => {});
        await page.waitForTimeout(800);
        await shoot(page, `2B-style-panel-axes-${theme}`);
        await page.getByRole('button', { name: 'Close chart appearance' }).click(quick).catch(() => {});
        await page.waitForTimeout(800);
        await stage.screenshot({ path: path.join(OUT, `2C-format-axis-titles-${theme}.png`), ...quick }).catch(() => {});
    });

    test(`ai sql chat ${theme}`, async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await boot(page, theme, 'DASHBOARD');
        // A stand-in for the AI; everything else runs for real (the SQL on
        // the local data, chart choice, insights, follow-up detection).
        const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body), headers: { 'Access-Control-Allow-Origin': '*' } });
        const sent: string[] = [];
        await page.route('**/api/llm/chat', async route => {
            const messages = route.request().postDataJSON()?.messages || [];
            const asked = String(messages.slice(-1)?.[0]?.content || '');
            sent.push(asked);
            if (String(messages[0]?.content || '').includes('assistant in QuickInsight')) {
                // The conversation AI (stand-in reply).
                const followUpQuestion = /follow ?up|isolated/i.test(asked.split('NEW MESSAGE').pop() || '');
                const chat = followUpQuestion
                    ? { message: 'Before anything is sent, I read the wording of your message. If it builds on the last answer, like "now by month", "what about profit?" or words such as "it" and "that", it is a follow-up and goes with your last question and its SQL, never the results. A complete question goes on its own, which saves tokens. The label under each message shows which it was, and you can tap the label in the message box to switch before sending.', suggestions: ['Revenue by month', 'Top 5 products by revenue'], analyze: null }
                    : /help me understand/i.test(asked.split('NEW MESSAGE').pop() || '')
                    ? { message: 'Happy to help. I can see your revenue, profit and quantity, split by product, category, country, city and month. A good place to start is where revenue comes from.', suggestions: ['Revenue by country', 'Profit by category'], analyze: null }
                    : { message: "You're welcome! Ask a follow-up any time, like \"only the top 5\".", suggestions: [], analyze: null };
                await route.fulfill(json({ choices: [{ message: { content: JSON.stringify(chat) } }], usage: { total_tokens: 420 } }));
                return;
            }
            const reply = /average sales per person/i.test(asked.split(/QUESTION|NEW MESSAGE/).pop() || '')
                // The 100, 0, 0, 0 example: one person made every sale.
                ? { action: 'answer', follow_up: false, title: 'Average sales per person', question: 'Average sales per person', sql: 'SELECT ROUND(AVG(total_sales), 2) AS avg_sales_per_person FROM (SELECT person, SUM(sales) AS total_sales FROM (VALUES (\'Ana\', 100), (\'Ben\', 0), (\'Cy\', 0), (\'Di\', 0)) AS t(person, sales) GROUP BY 1)', dimensions: [], measures: ['avg_sales_per_person'], explanation: 'Totalled each person, then averaged those totals.' }
                : asked.includes('Do not reply with action "chat"')
                ? { action: 'answer', follow_up: false, title: 'Revenue by country', question: 'Total revenue by country', sql: 'SELECT "country", ROUND(SUM("revenue"), 2) AS total_revenue FROM "data" GROUP BY 1 ORDER BY 2 DESC', dimensions: ['country'], measures: ['total_revenue'], explanation: 'Added up revenue for each country to show where sales come from.' }
                : /highest and lowest/i.test(asked)
                ? { action: 'answer', title: 'Highest and lowest product sales by month', question: 'For each month, the products with the highest and lowest total sales', dimensions: ['month', 'sales_type', 'product'], measures: ['total_sales'], explanation: 'Added up sales per product per month, then kept the top and bottom product in each month.', sql: 'WITH m AS (SELECT DATE_TRUNC(\'month\', CAST("order_date" AS DATE)) AS month, "product", SUM("revenue") AS total_sales FROM "data" GROUP BY 1, 2), r AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY month ORDER BY total_sales DESC) AS hi, ROW_NUMBER() OVER (PARTITION BY month ORDER BY total_sales ASC) AS lo FROM m) SELECT month, CASE WHEN hi = 1 THEN \'Highest\' ELSE \'Lowest\' END AS sales_type, "product", ROUND(total_sales, 2) AS total_sales FROM r WHERE hi = 1 OR lo = 1 ORDER BY month, sales_type' }
                : asked.includes('EARLIER IN THIS CHAT')
                ? { action: 'answer', follow_up: true, title: 'Revenue by month for the top products', question: 'Monthly total revenue', sql: 'SELECT DATE_TRUNC(\'month\', CAST("order_date" AS DATE)) AS month, ROUND(SUM("revenue"), 2) AS total_revenue FROM "data" GROUP BY 1 ORDER BY 1', dimensions: ['month'], measures: ['total_revenue'], explanation: 'Added up revenue for each calendar month.' }
                : /best products/i.test(asked)
                    ? { action: 'clarify', question: 'What does “best” mean for you?', options: [{ label: 'Total revenue', question: 'Top 10 products by total revenue' }, { label: 'Units sold', question: 'Top 10 products by total quantity sold' }, { label: 'Profit', question: 'Top 10 products by total profit' }] }
                    : { action: 'answer', title: 'Top products by revenue', question: 'Top 10 products by total revenue', sql: 'SELECT "product", ROUND(SUM("revenue"), 2) AS total_revenue FROM "data" GROUP BY 1 ORDER BY 2 DESC LIMIT 10', dimensions: ['product'], measures: ['total_revenue'], explanation: 'Added up revenue for each product and kept the top 10.' };
            await route.fulfill(json({ choices: [{ message: { content: JSON.stringify(reply) } }], usage: { total_tokens: asked.includes('EARLIER') ? 1180 : 1040 } }));
        });
        let nav = page.getByRole('button', { name: 'AI SQL', exact: true }).first();
        if (!(await nav.isVisible().catch(() => false))) {
            await page.getByRole('button', { name: 'Open navigation', exact: true }).click().catch(() => {});
            nav = page.getByRole('button', { name: 'AI SQL', exact: true }).first();
        }
        await nav.click();
        const quick = { timeout: 8000 };
        await page.waitForTimeout(800);
        await shoot(page, `34-ai-sql-chat-empty-${theme}`);
        const box = page.getByLabel('Ask a question about your data');
        const ask = async (question: string) => {
            await box.fill(question, quick).catch(() => {});
            await page.waitForTimeout(300);
            await box.press('Enter', quick).catch(() => {});
            await page.locator('.qi-chat-thinking').waitFor({ state: 'detached', ...quick }).catch(() => {});
            await page.waitForTimeout(2200);
        };
        await ask('How do you know if my question is follow up or isolated question?');
        await shoot(page, `33-ai-sql-chat-conversation-${theme}`);
        await ask('What are my best products?');
        await shoot(page, `37-ai-sql-chat-clarify-${theme}`);
        await page.locator('.qi-chat-chips button', { hasText: 'Total revenue' }).first().click(quick).catch(() => {});
        await page.locator('.qi-chat-thinking').waitFor({ state: 'detached', ...quick }).catch(() => {});
        await page.waitForTimeout(2500);
        await shoot(page, `35-ai-sql-chat-answer-${theme}`);
        // The mode chip while typing a follow-up.
        await box.fill('now by month', quick).catch(() => {});
        await page.waitForTimeout(400);
        await page.locator('.qi-chat-composer').screenshot({ path: path.join(OUT, `38-ai-sql-chat-composer-followup-${theme}.png`), ...quick }).catch(() => {});
        await ask('now by month');
        await shoot(page, `35-ai-sql-chat-followup-${theme}`);
        // "What does that mean?" is explained from the last answer, on this computer.
        await ask('What does that mean?');
        await page.locator('.qi-chat-row').last().screenshot({ path: path.join(OUT, `43-ai-sql-explain-${theme}.png`), ...quick }).catch(() => {});
        await ask('thanks!');
        await shoot(page, `35-ai-sql-chat-thanks-${theme}`);
        // A summary of the whole file: worked out locally, no AI call.
        const callsBefore = sent.length;
        await ask('Can you generate a summary of my dataset uploaded?');
        await shoot(page, `40-ai-sql-chat-overview-${theme}`);
        await page.locator('.qi-chat-answer').last().screenshot({ path: path.join(OUT, `40-ai-sql-chat-overview-card-${theme}.png`), ...quick }).catch(() => {});
        test.info().annotations.push({ type: 'overview-ai-calls', description: String(sent.length - callsBefore) });
        // Conversation first, then the same message switched to analysis.
        await ask('Can you help me understand my sales?');
        await shoot(page, `41-ai-sql-chat-help-${theme}`);
        await box.fill('Can you help me understand my sales?', quick).catch(() => {});
        await page.waitForTimeout(300);
        await page.locator('.qi-chat-mode').click(quick).catch(() => {});
        await page.waitForTimeout(300);
        await page.locator('.qi-chat-composer').screenshot({ path: path.join(OUT, `41-ai-sql-chat-switched-${theme}.png`), ...quick }).catch(() => {});
        await box.press('Enter', quick).catch(() => {});
        await page.locator('.qi-chat-thinking').waitFor({ state: 'detached', ...quick }).catch(() => {});
        await page.waitForTimeout(2200);
        await shoot(page, `41-ai-sql-chat-switched-answer-${theme}`);
        await ask('What is the average sales per person?');
        await page.locator('.qi-chat-answer').last().screenshot({ path: path.join(OUT, `42-ai-sql-average-caution-${theme}.png`), ...quick }).catch(() => {});
        await ask('show me month wise highest and lowest sales for products');
        await shoot(page, `39-ai-sql-chat-extremes-${theme}`);
        await page.locator('.qi-chat-answer').last().screenshot({ path: path.join(OUT, `39-ai-sql-chat-extremes-card-${theme}.png`), ...quick }).catch(() => {});
        await box.fill('I cannot see the product names in the visual, why?', quick).catch(() => {});
        await page.waitForTimeout(400);
        await page.locator('.qi-chat-composer').screenshot({ path: path.join(OUT, `39-ai-sql-chat-complaint-mode-${theme}.png`), ...quick }).catch(() => {});
        await box.fill('', quick).catch(() => {});
        // Exactly two AI calls so far: the clarify and the follow-up's history.
        test.info().annotations.push({ type: 'ai-calls', description: `${sent.length} calls; follow-up carried history: ${sent.some(text => text.includes('EARLIER IN THIS CHAT'))}` });
        await page.getByRole('button', { name: /Full screen/ }).last().click(quick).catch(() => {});
        await page.locator('#ai-sql-result-workspace').waitFor(quick).catch(() => {});
        await page.waitForTimeout(2000);
        await shoot(page, `35-ai-sql-answer-extremes-${theme}`);
        await page.getByRole('button', { name: 'Back', exact: true }).click(quick).catch(() => {});
        await page.setViewportSize({ width: 900, height: 1100 });
        await page.waitForTimeout(1200);
        await shoot(page, `36-ai-sql-chat-narrow-${theme}`);
    });

    test(`data story ${theme}`, async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await boot(page, theme, 'DASHBOARD');
        // No AI: any call to the model would fail this check.
        let aiCalls = 0;
        await page.route('**/api/llm/chat', route => { aiCalls++; return route.abort(); });
        let open = page.getByRole('button', { name: /Data Story/ }).first();
        if (!(await open.isVisible().catch(() => false))) {
            const menu = page.getByRole('button', { name: 'Open navigation', exact: true });
            if (await menu.isVisible().catch(() => false)) await menu.click();
            open = page.getByRole('button', { name: /Data Story/ }).first();
        }
        if (!(await open.isVisible().catch(() => false))) { await openNavGroups(page); open = page.getByRole('button', { name: /Data Story/ }).first(); }
        await open.click();
        await page.locator('.qi-story-slide').waitFor({ timeout: 15000 });
        const slides = await page.locator('.qi-story-dots button').count();
        for (let i = 0; i < slides; i++) {
            await page.waitForTimeout(1200);
            await shoot(page, `70-data-story-${String(i + 1).padStart(2, '0')}-${theme}`);
            await page.keyboard.press('ArrowRight');
        }
        await page.setViewportSize({ width: 390, height: 844 });
        await page.keyboard.press('Home').catch(() => {});
        for (let i = 0; i < slides; i++) await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(1200);
        await shoot(page, `71-data-story-phone-${theme}`);
        expect(aiCalls).toBe(0);
    });

    test(`older cleaning ${theme}`, async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await boot(page, theme, 'DASHBOARD', { oldCleaning: true });
        let nav = page.getByRole('button', { name: 'Dataset Workspace', exact: true }).first();
        if (!(await nav.isVisible().catch(() => false))) {
            await page.getByRole('button', { name: 'Open navigation', exact: true }).click().catch(() => {});
            nav = page.getByRole('button', { name: 'Dataset Workspace', exact: true }).first();
        }
        await nav.click();
        await page.getByRole('button', { name: 'Review and decide' }).first().click();
        const panel = page.locator('.qi-chk:visible').first();
        await panel.waitFor({ timeout: 10000 });
        await panel.getByRole('button', { name: /Removed 19 duplicate rows/ }).first().click().catch(() => {});
        await page.waitForTimeout(600);
        await panel.screenshot({ path: path.join(OUT, `52-older-cleaning-${theme}.png`) });
        await panel.getByRole('button', { name: /Clean it again/ }).click();
        await page.locator('.qi-chk-older').waitFor({ state: 'detached', timeout: 30000 }).catch(() => {});
        await page.waitForTimeout(1500);
        await shoot(page, `52-older-cleaning-after-${theme}`);
        expect(await page.locator('.qi-chk-older').count()).toBe(0);
    });

    test(`workspaces ${theme}`, async ({ page }) => {
        await boot(page, theme, 'DASHBOARD');
        const openNav = async (label: string) => {
            let nav = page.getByRole('button', { name: label, exact: true }).first();
            if (!(await nav.isVisible().catch(() => false))) {
                const toggle = page.getByRole('button', { name: 'Open navigation', exact: true });
                if (await toggle.isVisible().catch(() => false)) await toggle.click();
                nav = page.getByRole('button', { name: label, exact: true }).first();
            }
            if (!(await nav.isVisible().catch(() => false))) return false;
            await nav.click();
            return true;
        };

        if (await openNav('Question Builder')) {
            await shoot(page, `20-question-builder-${theme}`);
            const dimension = page.locator('.qi-builder-dimension button[aria-haspopup="listbox"]').first();
            if (await dimension.isVisible().catch(() => false)) {
                await dimension.click();
                await shoot(page, `21-builder-dropdown-${theme}`);
                await page.getByRole('option', { name: 'Category', exact: true }).click().catch(() => {});
                await page.waitForTimeout(2500);
                await shoot(page, `22-builder-result-${theme}`);
                // Every "Views" chip, so each suggested chart is checked.
                const chips = page.locator('.qi-chart-suggestion');
                const chipCount = await chips.count();
                for (let i = 0; i < chipCount; i++) {
                    await chips.nth(i).click().catch(() => {});
                    await shoot(page, `23-builder-view-${i + 1}-${theme}`);
                }
                for (const field of ['country', 'funnel_stage']) {
                    await dimension.click().catch(() => {});
                    await page.getByRole('option', { name: new RegExp(`^${field.replace('_', '[_ ]')}$`, 'i') }).first().click().catch(() => {});
                    await page.waitForTimeout(2500);
                    await shoot(page, `24-builder-${field}-${theme}`);
                }
                // Click to explore: menu → break down → trail → rows.
                await dimension.click().catch(() => {});
                await page.getByRole('option', { name: 'Category', exact: true }).click().catch(() => {});
                await page.waitForTimeout(2500);
                if (await openExploreMenu(page, page.locator('.qi-visual-stage canvas').first())) {
                    await page.waitForTimeout(300);
                    await page.screenshot({ path: path.join(OUT, `25-builder-click-menu-${theme}.png`) });
                    await page.locator('.qi-explore-menu [role="menuitem"]').filter({ hasText: /^by / }).first().click().catch(() => {});
                    await page.waitForTimeout(2500);
                    await shoot(page, `26-builder-drilled-${theme}`);
                    if (await openExploreMenu(page, page.locator('.qi-visual-stage canvas').first())) {
                        await page.locator('.qi-explore-menu [role="menuitem"]').filter({ hasText: /^See the/ }).first().click().catch(() => {});
                        await page.waitForTimeout(800);
                        await shoot(page, `27-builder-rows-${theme}`);
                        await page.keyboard.press('Escape');
                    }
                }

            }
        }
        for (const [label, file] of [
            ['AI SQL', '30-ai-sql'],
            ['Discover', '40-discover'],
            ['Dataset Workspace', '50-dataset-workspace'],
            ['Data Source', '60-data-source'],
        ] as const) {
            if (!(await openNav(label))) continue;
            await shoot(page, `${file}-${theme}`);
            if (file !== '50-dataset-workspace') continue;
            // The overview's one-line status opens the checklist.
            await page.getByRole('button', { name: 'Review and decide' }).first().click().catch(() => {});
            await page.waitForTimeout(800);
            const checklist = page.locator('.qi-chk:visible').first();
            if (await checklist.isVisible().catch(() => false)) {
                // Open a fixed item: why it was done, what goes wrong without it, the measured amount.
                await checklist.getByRole('button', { name: /Removed 3 duplicate rows/ }).click().catch(() => {});
                await page.waitForTimeout(400);
                await page.screenshot({ path: path.join(OUT, `51-checklist-${theme}.png`), fullPage: true });
                await checklist.screenshot({ path: path.join(OUT, `51-what-we-changed-${theme}.png`) }).catch(() => {});
                await checklist.getByRole('button', { name: 'Keep the copies' }).click().catch(() => {});
                await page.waitForTimeout(4000);
                await shoot(page, `52-after-undo-${theme}`);
            }
            // Every workspace section, full page, for layout review.
            const sections: [string, string][] = [['Overview', 'overview'], ['Data', 'data'], ['Columns', 'columns'], ['Cleaning', 'cleaning']];
            for (const [tab, slug] of sections) {
                const button = page.locator('[role="tablist"]:visible [role="tab"]').filter({ hasText: new RegExp(`^${tab}$`) }).first();
                if (!(await button.isVisible().catch(() => false))) continue;
                await button.click().catch(() => {});
                await page.waitForTimeout(1500);
                await page.screenshot({ path: path.join(OUT, `53-ws-${slug}-${theme}.png`) });
                if (slug === 'cleaning') {
                    // The checklist: decide on flagged values and on blank cells, then the apply bar.
                    const quick = { timeout: 5000 };
                    await page.getByRole('radio', { name: /They are real: keep them/ }).first().check(quick).catch(() => {});
                    await page.getByRole('radio', { name: /Same thing: merge them/ }).first().check(quick).catch(() => {});
                    await page.getByRole('radio', { name: /Count a blank as 0/ }).first().check(quick).catch(() => {});
                    await page.waitForTimeout(400);
                    await page.screenshot({ path: path.join(OUT, `55-cleaning-review-${theme}.png`), fullPage: true });
                    await page.locator('.qi-chk-item.is-blank').first().screenshot({ path: path.join(OUT, `55-blank-choice-${theme}.png`), ...quick }).catch(() => {});
                    await page.locator('.qi-review-bar').first().screenshot({ path: path.join(OUT, `55-cleaning-review-bar-${theme}.png`), ...quick }).catch(() => {});
                    await page.getByRole('button', { name: 'Apply changes' }).first().click(quick).catch(() => {});
                    await page.waitForTimeout(5000);
                    await page.screenshot({ path: path.join(OUT, `56-cleaning-applied-${theme}.png`), fullPage: true });
                    // Your rules: write a check once, applied on every re-clean.
                    await page.getByRole('button', { name: 'Add a rule' }).first().click(quick).catch(() => {});
                    await page.locator('.qi-rules-form select').first().selectOption('revenue', quick).catch(() => {});
                    await page.getByLabel('Rule value').fill('100', quick).catch(() => {});
                    await page.locator('.qi-rules').first().screenshot({ path: path.join(OUT, `57-cleaning-rule-form-${theme}.png`), ...quick }).catch(() => {});
                    await page.getByRole('button', { name: 'Add and re-clean' }).first().click(quick).catch(() => {});
                    await page.waitForTimeout(5000);
                    await page.locator('.qi-rules').first().screenshot({ path: path.join(OUT, `58-cleaning-rules-${theme}.png`), ...quick }).catch(() => {});
                    await page.screenshot({ path: path.join(OUT, `59-cleaning-after-rule-${theme}.png`), fullPage: true });
                }
                if (slug === 'overview') {
                    await page.locator('.qi-ws-row:visible').filter({ hasText: 'revenue' }).first().click().catch(() => {});
                    await page.locator('.qi-ws-row:visible').filter({ hasText: 'category' }).first().click().catch(() => {});
                    await page.locator('.qi-ws-card:visible').filter({ hasText: 'What\'s in it' }).first().screenshot({ path: path.join(OUT, `54-ws-columns-open-${theme}.png`) }).catch(() => {});
                }
                if (slug === 'columns') {
                    await page.locator('.qi-map:visible .qi-ws-row p').filter({ hasText: /^revenue$/ }).first().click().catch(() => {});
                    await page.waitForTimeout(500);
                    await page.screenshot({ path: path.join(OUT, `57-ws-mapping-row-${theme}.png`) });
                }
                if (slug === 'cleaning') {
                    await page.getByRole('button', { name: 'See every check, step by step' }).first().click().catch(() => {});
                    await page.waitForTimeout(500);
                    await page.locator('.qi-step:visible button[aria-expanded]').first().click().catch(() => {});
                    await page.waitForTimeout(500);
                    await page.screenshot({ path: path.join(OUT, `55-ws-cleaning-step-${theme}.png`) });
                    await page.getByRole('button', { name: 'Your steps', exact: true }).click().catch(() => {});
                    await page.waitForTimeout(1200);
                    await page.screenshot({ path: path.join(OUT, `56-ws-fix-by-hand-${theme}.png`) });
                }
            }
        }
    });
}
