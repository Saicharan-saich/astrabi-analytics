/**
 * Answer shapes where a percentage sits beside amounts, counts or other rates.
 * Each goes through the real AI SQL answer builder and presentation; the
 * browser test then reads every series as the chart shows it (tooltips, labels
 * and axes share one formatter) and checks that each percentage shows "%" and
 * nothing else does.
 *
 * When a wrong "%" is reported, its shape is added here so it can't come back.
 */
import { ColumnType, type Dataset } from '../types';
import { seriesName } from '../utils/seriesName';

export interface NumberShape {
    id: string;
    question: string;
    sql: string;
    rows: Record<string, any>[];
    dimensions?: string[];
    measures?: string[];
    /** Columns that must read as percentages wherever they are drawn. */
    percent: string[];
    /** Columns that must never carry a "%". */
    notPercent: string[];
}

export const restaurant = {
    id: 'restaurant', name: 'restaurant.xlsx', totalRows: 3, etlLogs: [], version: 1,
    rows: [
        { location: 'Riverside', order_date: '2026-01-02', net_sales: 100, profit: 60, discount_amount: 2, orders: 1, returned: 'No' },
        { location: 'City Centre', order_date: '2026-02-03', net_sales: 90, profit: 50, discount_amount: 1, orders: 1, returned: 'Yes' },
        { location: 'Harbour', order_date: '2026-03-04', net_sales: 80, profit: 40, discount_amount: 0, orders: 1, returned: 'No' },
    ],
    columns: [
        { name: 'location', type: ColumnType.DIMENSION }, { name: 'order_date', type: ColumnType.DATE },
        { name: 'net_sales', type: ColumnType.METRIC }, { name: 'profit', type: ColumnType.METRIC },
        { name: 'discount_amount', type: ColumnType.METRIC }, { name: 'orders', type: ColumnType.METRIC },
        { name: 'returned', type: ColumnType.DIMENSION },
    ],
} as unknown as Dataset;

const places = ['Riverside', 'City Centre', 'Harbour'];
const margin = (key: string) => places.map((location, i) => ({ location, [key]: [68.91, 68.68, 68.66][i], total_profit: [19647.99, 26500.25, 18900.5][i], total_net_sales: [28511.4, 38585.1, 27527.75][i], group_size: [933, 1100, 967][i] }));

export const NUMBER_SHAPES: NumberShape[] = [
    {
        id: 'margin-pct-beside-profit', // reported 30 Nov: profit read "19647.99%", margin had no "%"
        question: 'What is the profit margin for each location, as a percentage of total net sales?',
        sql: 'SELECT "location", ROUND(100.0 * SUM("profit") / NULLIF(SUM("net_sales"), 0), 2) AS profit_margin_pct, SUM("profit") AS total_profit, SUM("net_sales") AS total_net_sales, COUNT(*) AS group_size FROM "data" GROUP BY 1 ORDER BY 2 DESC',
        rows: margin('profit_margin_pct'), dimensions: ['location'], measures: ['profit_margin_pct', 'total_profit', 'total_net_sales', 'group_size'],
        percent: ['profit_margin_pct'], notPercent: ['total_profit', 'total_net_sales', 'group_size'],
    },
    {
        id: 'margin-without-pct-in-name',
        question: 'What is the profit margin for each location, as a percentage of total net sales?',
        sql: 'SELECT "location", ROUND(100.0 * SUM("profit") / NULLIF(SUM("net_sales"), 0), 2) AS profit_margin, SUM("profit") AS total_profit, SUM("net_sales") AS total_net_sales, COUNT(*) AS group_size FROM "data" GROUP BY 1 ORDER BY 2 DESC',
        rows: margin('profit_margin'), dimensions: ['location'], measures: ['profit_margin', 'total_profit', 'total_net_sales', 'group_size'],
        percent: ['profit_margin'], notPercent: ['total_profit', 'total_net_sales', 'group_size'],
    },
    {
        id: 'margin-percentage-word',
        question: 'Profit margin percentage by location',
        sql: 'SELECT "location", ROUND(SUM("profit") * 100.0 / SUM("net_sales"), 1) AS profit_margin_percentage, SUM("profit") AS total_profit FROM "data" GROUP BY 1',
        rows: places.map((location, i) => ({ location, profit_margin_percentage: [68.9, 68.7, 68.7][i], total_profit: [19647.99, 26500.25, 18900.5][i] })),
        dimensions: ['location'], measures: ['profit_margin_percentage', 'total_profit'],
        percent: ['profit_margin_percentage'], notPercent: ['total_profit'],
    },
    {
        id: 'rate-with-count',
        question: 'Which location has the highest return rate?',
        sql: 'SELECT "location", COUNT(*) AS order_count, ROUND(100.0 * COUNT_IF("returned" = \'Yes\') / COUNT(*), 1) AS return_rate_pct FROM "data" GROUP BY 1 ORDER BY 3 DESC',
        rows: places.map((location, i) => ({ location, order_count: [933, 1100, 967][i], return_rate_pct: [8.2, 7.1, 6.4][i] })),
        dimensions: ['location'], measures: ['return_rate_pct', 'order_count'],
        percent: ['return_rate_pct'], notPercent: ['order_count'],
    },
    {
        id: 'rate-as-fraction',
        question: 'Discount rate by location',
        sql: 'SELECT "location", ROUND(SUM("discount_amount") / NULLIF(SUM("net_sales"), 0), 4) AS discount_rate FROM "data" GROUP BY 1',
        rows: places.map((location, i) => ({ location, discount_rate: [0.0712, 0.0645, 0.059][i] })),
        dimensions: ['location'], measures: ['discount_rate'],
        percent: ['discount_rate'], notPercent: [],
    },
    {
        id: 'share-of-total',
        question: 'What share of net sales does each location bring?',
        sql: 'SELECT "location", ROUND(100.0 * SUM("net_sales") / SUM(SUM("net_sales")) OVER (), 1) AS net_sales_share_pct FROM "data" GROUP BY 1',
        rows: places.map((location, i) => ({ location, net_sales_share_pct: [30.2, 40.7, 29.1][i] })),
        dimensions: ['location'], measures: ['net_sales_share_pct'],
        percent: ['net_sales_share_pct'], notPercent: [],
    },
    {
        id: 'share-beside-amount',
        question: 'Net sales by location and its share of the total',
        sql: 'SELECT "location", SUM("net_sales") AS total_net_sales, ROUND(100.0 * SUM("net_sales") / SUM(SUM("net_sales")) OVER (), 1) AS share_pct FROM "data" GROUP BY 1 ORDER BY 2 DESC',
        rows: places.map((location, i) => ({ location, total_net_sales: [38585.1, 28511.4, 27527.75][i], share_pct: [40.7, 30.2, 29.1][i] })),
        dimensions: ['location'], measures: ['total_net_sales', 'share_pct'],
        percent: ['share_pct'], notPercent: ['total_net_sales'],
    },
    {
        id: 'discount-amount-is-money',
        question: 'Total discount amount by location',
        sql: 'SELECT "location", SUM("discount_amount") AS total_discount_amount FROM "data" GROUP BY 1',
        rows: places.map((location, i) => ({ location, total_discount_amount: [812.4, 640.15, 590][i] })),
        dimensions: ['location'], measures: ['total_discount_amount'],
        percent: [], notPercent: ['total_discount_amount'],
    },
    {
        id: 'monthly-amount-with-growth',
        question: 'Monthly net sales and growth',
        sql: 'SELECT DATE_TRUNC(\'month\', CAST("order_date" AS DATE)) AS period, SUM("net_sales") AS total_net_sales, ROUND(100.0 * (SUM("net_sales") - LAG(SUM("net_sales")) OVER (ORDER BY 1)) / LAG(SUM("net_sales")) OVER (ORDER BY 1), 1) AS growth_pct FROM "data" GROUP BY 1 ORDER BY 1',
        rows: ['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01'].map((period, i) => ({ period, total_net_sales: [31000, 33500, 32100, 36000][i], growth_pct: [0, 8.1, -4.2, 12.1][i] })),
        dimensions: ['period'], measures: ['total_net_sales', 'growth_pct'],
        percent: ['growth_pct'], notPercent: ['total_net_sales'],
    },
];

/** The presented charts (written by __tests__/percentFormats.test.ts, read by the browser test). */
export const PRESENTED_FILE = 'e2e-visual/numberShapes.presented.json';

/** The name each column is drawn under (legend, tooltip). */
export const drawnName = (column: string) => seriesName(column);
