
export enum ColumnType {
  DIMENSION = 'DIMENSION',
  METRIC = 'METRIC',
  DATE = 'DATE',
  ID = 'ID',
  BOOLEAN = 'BOOLEAN',
  UNKNOWN = 'UNKNOWN'
}

export type PhysicalDataType = 'number' | 'date' | 'boolean' | 'string' | 'mixed' | 'unknown';

export interface ColumnConversionProfile {
  sourceType: PhysicalDataType;
  normalizedType: PhysicalDataType;
  nonNullCount: number;
  convertedCount: number;
  invalidCount: number;
  parseSuccessRate: number;
  samples: { before: any; after: any }[];
}

export interface ColumnDefinition {
  name: string;
  type: ColumnType;
  originalType: string;
  /** Runtime storage type after ETL. This is distinct from analytical role (`type`). */
  physicalType?: PhysicalDataType;
  /** Auditable evidence describing the source-to-normalized conversion. */
  conversion?: ColumnConversionProfile;
  /** Provenance for materialised template metrics; used to keep old uploads correct. */
  derivedTemplateId?: string;
  derivedFormulaVersion?: number;
  derivedInputColumns?: Record<string, string>;
  /** percent_points: the source wrote these as "12.5%", stored as 12.5 — never rescale ×100. */
  valueUnit?: 'percent_points';
  /** ISO currency of a money column, from its header ("Price (£)") or its values ("£12"). */
  currency?: string;
}

export interface RowMatch {
  column: string;
  outside?: [number, number];
  exempt?: number[];
  values?: string[];
  negative?: boolean;
  blank?: boolean;
  /** Pairing flags: rows whose `column` differs from the usual value for their `by` value. */
  by?: string;
  usual?: Record<string, string>;
}

export interface ETLLog {
  step: string;
  stepNumber?: number;
  details: string;
  status: 'applied' | 'skipped' | 'info';
  timestamp: number;
  rowsBefore?: number;
  rowsAfter?: number;
  affectedColumns?: string[];
  affectedRows?: number;
  /** Sample rows that were removed (for duplicate/empty row removal) */
  removedRowSamples?: Record<string, any>[];
  /** Before/after value samples for column transforms */
  transformSamples?: { column: string; before: any; after: any }[];
  /**
   * Which rows of the cleaned data this entry is about, so "View rows" can
   * list every one of them (not just examples): values outside a range,
   * particular values, negatives, or blanks in one column.
   */
  rowMatch?: RowMatch;
  /** Totals check: each measure's total in the file vs after cleaning. */
  totalsCheck?: { column: string; uploaded: number | null; /** Total after removing rows, before values were cleaned. */ tidied?: number; cleaned: number; blanked: number; changed: number }[];
  /** Re-run the cleaning with this option to reverse (or restore) the step. */
  revert?: { option: EtlUndoOption; value: boolean | 'day_first' | 'month_first' | Record<string, string> | CleaningRule[] | CleaningStep[] | ValueFix[] | null; label: string };
  /** A flag the user can decide on in the cleaning review. */
  decision?: {
    kind: 'outlier' | 'typo' | 'flag';
    column: string;
    /** For kind 'flag': the decision key in EtlOptions.flagDecisions. */
    key?: string;
    /** For kind 'flag': the choices offered, in order. */
    options?: { choice: 'keep' | 'remove' | 'fix'; label: string }[];
  };
  /** Example rows a flag is about (not removed). */
  sampleRows?: Record<string, any>[];
  /** Blank cells per column (the 'Blank Values' step). */
  blanks?: BlankProfile[];
  /** What each number column added up to on the rows this step removed. */
  removedAmounts?: Record<string, number>;
  /** The person's own reason for a step they added. */
  reason?: string;
}

/** A check an analyst writes once; applied on every re-run of the cleaning. */
export interface CleaningRule {
  id: string;
  column: string;
  test: 'min' | 'max' | 'not_blank' | 'one_of' | 'matches' | 'unique' | 'not_future';
  /** The number, the comma-separated list, or the pattern. */
  value?: string;
  /** Flag the rows for review, or remove them every time. */
  action: 'flag' | 'remove';
}

/** Cleaning steps a user can reverse after upload. Stored on the dataset so a re-run keeps the choice. */
/**
 * A value someone changed by hand in "View rows": in rows where every `where`
 * column has the given value, set `column` to `to`. Repeats on every re-clean
 * and on future files (with a saved setup).
 */
export interface ValueFix {
  column: string;
  where: Record<string, string>;
  to: string | number | null;
}

export interface EtlOptions {
  /** Values changed by hand, applied after values are tidied and before the checks. */
  valueFixes?: ValueFix[];
  keepDuplicateRows?: boolean;
  keepTotalRows?: boolean;
  keepWideLayout?: boolean;
  keepNameColumns?: boolean;
  keepPlaceholders?: boolean;
  keepCategorySpellings?: boolean;
  skipAllocation?: boolean;
  skipLineCost?: boolean;
  /** Reading of dates like 03/04/2025 when nothing in the data decides it. */
  dateOrder?: 'day_first' | 'month_first';
  /** Per measure column: what to do with values outside the usual range. */
  outlierDecisions?: Record<string, 'keep' | 'remove' | 'cap'>;
  /** Per category column: merge likely typos into one spelling, or keep them. */
  typoDecisions?: Record<string, 'merge' | 'keep'>;
  /** Decisions on the other quality flags, keyed by flag (e.g. "valid:email"). */
  flagDecisions?: Record<string, 'keep' | 'remove' | 'fix'>;
  /** Leave mixed units (kg and g in one column) as written. */
  keepMixedUnits?: boolean;
  /** Checks the analyst wrote; applied on every re-run. */
  customRules?: CleaningRule[];
  /** Per column: what blank cells mean. Unset = leave numbers and dates blank, show categories as "Unknown". */
  blankDecisions?: Record<string, BlankChoice>;
  /** Steps the person added by hand, run in order after the automatic cleaning, on every clean. */
  manualSteps?: CleaningStep[];
}

/** The kinds of step a person can add by hand. */
export type StepKind =
  | 'filter_rows' | 'remove_duplicates'
  | 'remove_columns' | 'keep_columns' | 'rename_column' | 'change_type'
  | 'fill_blanks' | 'find_replace' | 'group_values' | 'tidy_text' | 'round_numbers'
  | 'split_column' | 'join_columns' | 'calculated_column' | 'date_part'
  | 'unpivot' | 'group_by' | 'pivot' | 'combine';

export type FilterOp = 'equals' | 'not_equals' | 'contains' | 'not_contains' | 'starts_with' | 'ends_with'
  | 'greater' | 'greater_eq' | 'less' | 'less_eq' | 'between' | 'blank' | 'not_blank' | 'one_of';

/**
 * One recorded cleaning step. Only the fields its kind uses are set. Steps
 * name columns, never rows, so they replay on next month's file.
 */
export interface CleaningStep {
  id: string;
  kind: StepKind;
  /** Switched off: kept in the list but not run. */
  off?: boolean;
  /** Why the step is there, in the person's words ("Blank region = online orders"). */
  note?: string;
  column?: string;
  columns?: string[];
  /** filter_rows */
  op?: FilterOp;
  value?: string;
  value2?: string;
  action?: 'keep' | 'remove';
  /** remove_duplicates: which copy stays. */
  keepCopy?: 'first' | 'last';
  /** rename_column: new name · change_type: new kind · unpivot: name of the new label column. */
  to?: string;
  /** fill_blanks */
  fill?: 'value' | 'zero' | 'down' | 'up' | 'average' | 'median' | 'most_common';
  /** find_replace */
  find?: string;
  replace?: string;
  wholeCell?: boolean;
  matchCase?: boolean;
  /** group_values: these values become one. */
  groups?: { from: string[]; to: string }[];
  /** tidy_text */
  textCase?: 'keep' | 'upper' | 'lower' | 'title' | 'sentence';
  /** round_numbers */
  decimals?: number;
  /** split_column / join_columns */
  separator?: string;
  names?: string[];
  keepOriginal?: boolean;
  /** New column made by the step (calculated, date part, joined, unpivot values, …). */
  name?: string;
  /** calculated_column: column [operator] column-or-number */
  operator?: '+' | '-' | '*' | '/' | 'pct_change' | 'pct_of';
  rightColumn?: string;
  rightNumber?: number;
  /** date_part */
  part?: 'year' | 'quarter' | 'month' | 'month_name' | 'year_month' | 'week' | 'weekday' | 'day';
  /** group_by */
  groupBy?: string[];
  totals?: { column: string; how: 'sum' | 'average' | 'count' | 'min' | 'max' | 'count_distinct'; name: string }[];
  /** pivot: the column whose values fill the new columns, and how several values for one cell combine. */
  valueColumn?: string;
  how?: 'sum' | 'average' | 'count' | 'min' | 'max' | 'first';
  /**
   * combine: 'append' adds the other file's rows underneath; 'match' brings
   * columns across from the other file where a key matches (column = key here,
   * rightColumn = key there, columns = what to bring). The other file is
   * remembered by name and its columns, never its rows.
   */
  mode?: 'append' | 'match';
  source?: { name: string; headers: string[] };
}
/**
 * A saved cleaning setup: the cleaning choices for one kind of file (a client's
 * monthly export), applied automatically to every later file with the same
 * columns. Holds choices and column names only, never rows.
 */
export interface CleaningSetup {
  id: string;
  /** e.g. "Acme · monthly sales export". */
  name: string;
  createdAt: number;
  updatedAt: number;
  /** The file's headers as uploaded, used to recognise the next file. */
  headers: string[];
  /** The cleaned columns and their kinds, to spot a file that has changed. */
  columns: { name: string; type: ColumnType }[];
  /** Every cleaning choice: rules, blank decisions, reviews, undone steps. */
  etlOptions: EtlOptions;
  /** Column kinds set by hand. */
  columnTypes?: Record<string, ColumnType>;
  notes?: string;
  timesUsed?: number;
  lastUsedAt?: number;
  /** Received from an admin (read-only here): who shared it. */
  sharedBy?: string;
  /** The question pack: builder questions to run on every file cleaned with this setup. */
  questions?: SavedQuestion[];
}

/** A Question Builder question kept to run again: a name and the builder's choices, never rows. */
export interface SavedQuestion {
  id: string;
  name: string;
  /** The builder's choices. `_when` keeps a calendar period moving with the date ('last_month' | 'last_quarter'). */
  config: Record<string, any>;
  createdAt: number;
  chartType?: string;
  /** The data it was asked of, to show beside it. */
  datasetName?: string;
}

/** One way a new file differs from the setup it was cleaned with. */
export interface SetupChange {
  kind: 'missing_column' | 'new_column' | 'kind_changed' | 'choice_skipped';
  column: string;
  /** Plain words for the person. */
  text: string;
  /** Could it change the numbers? */
  serious: boolean;
}

/** On a dataset: which setup cleaned it, and how the file compared. */
export interface AppliedSetup {
  id: string;
  name: string;
  /** 'exact' = the same columns; 'close' = most columns match. */
  match: 'exact' | 'close';
  appliedAt: number;
  changes: SetupChange[];
  /** The setup was saved from this data (rather than applied to it). */
  savedHere?: boolean;
}

/** What to do with a column's blank cells. */
export type BlankChoice = 'leave' | 'zero' | 'typical' | 'remove';

/** One column's blank cells, measured before any blank decision is applied. */
export interface BlankProfile {
  column: string;
  kind: 'number' | 'category' | 'date' | 'other';
  /** Blank cells (for categories: cells the cleaning shows as `fillWord`). */
  blanks: number;
  /** Rows at that point of the cleaning. */
  rows: number;
  /** Numbers only: the filled cells, their sum and median, and how many are 0. */
  filled?: number;
  sum?: number;
  median?: number;
  zeros?: number;
  /** Categories only: the word blanks are shown as. */
  fillWord?: string;
  /** What each measure adds up to on the rows where this column is blank. */
  onBlankRows?: { column: string; amount: number }[];
  /** The choice in force when the data was cleaned. */
  choice: BlankChoice;
}
export type EtlUndoOption = keyof EtlOptions;
/** A choice the user makes on a flagged step in the cleaning review. */
export type EtlDecision =
  | { kind: 'outlier'; column: string; choice: 'keep' | 'remove' | 'cap' }
  | { kind: 'typo'; column: string; choice: 'merge' | 'keep' };

export interface TimeContext {
  minDate: string; // ISO Date string YYYY-MM-DD
  maxDate: string; // ISO Date string YYYY-MM-DD
  defaultAnchorDate: string; // ISO Date string YYYY-MM-DD — max of the anchor column
  anchorDateColumn: string; // Which date column drives the time anchor (e.g. "order_date")
  dateColumnMaxDates: Record<string, string>; // Per-column max dates: { "order_date": "2018-12-31", "ship_date": "2019-01-05" }
}

export interface DimDateRow {
  date_key: string;       // YYYY-MM-DD
  year: number;
  quarter: number;
  quarter_label: string;  // "Q4 2017"
  month: number;
  month_name: string;     // "December"
  month_short: string;    // "Dec"
  week_of_year: number;
  day_of_month: number;
  day_of_week: number;    // Mon=1 .. Sun=7 (ISO)
  day_name: string;       // "Monday"
  is_weekend: boolean;
  fiscal_year: number;    // April start
  fiscal_quarter: number;
}

// ─── Connection Mode Types ───────────────────────────────────────
export type ConnectionMode = 'import' | 'live';

export interface LiveConnectionInfo {
  connectionId: string;      // Backend connection ID (kept alive for live mode)
  dbType: 'mssql' | 'pg';   // Database engine type
  tables: string[];          // Selected source tables
  joinEdges: any[];          // Join edges for multi-table merging
  // Non-sensitive metadata for reconnection (password is NEVER stored)
  host?: string;
  port?: string;
  database?: string;
  username?: string;
  ssl?: boolean;
}

// ─── AI Semantic Profiling Types ─────────────────────────────────
export interface ColumnSemantic {
  role: ColumnType;
  aggregation: 'SUM' | 'AVG' | 'COUNT' | 'COUNT_DISTINCT' | 'MIN' | 'MAX' | 'NONE';
  format: 'currency_usd' | 'currency_eur' | 'percent' | 'raw' | 'count' | 'date_iso';
  humanLabel: string;
  description: string;
  semanticRole?: string;         // Canonical role: "primary_metric", "primary_dimension", "primary_date", etc.
  isHidden: boolean;             // Auto-hide junk/system columns
  // ── The column's meaning, used for every question (services/columnDictionary) ──
  /** Which way is good: more sales is better, more defects is worse. */
  goodDirection?: 'higher' | 'lower' | 'neutral';
  /** What a value below zero means ("spent more than budgeted"). */
  negativeMeans?: string;
  /** Everyday words people use for it ("over budget", "losses", "drop-offs"). */
  aliases?: string[];
  /** The unit: "£", "days", "minutes", "%", "units". */
  unit?: string;
  /** Who said so last: worked out by rules, written by the AI, or set by the user (wins). */
  meaningSource?: 'rules' | 'ai' | 'user';
  /** False when the meaning is a guess (an abbreviation like "LOS", an internal code): the user is asked. */
  meaningSure?: boolean;
  /** The plain question to ask the user about it ("What does LOS mean in your file?"). */
  meaningQuestion?: string;
  /** True when the AI checked this meaning against the web (names and metadata only were looked up). */
  meaningCheckedOnline?: boolean;
  /** Where the meaning was checked: up to three pages. */
  meaningSources?: { title: string; url: string }[];
}

export interface MaskedColumnProfile {
  name: string;
  inferredType: 'string' | 'number' | 'date' | 'boolean';
  nullRate: number;              // 0.02 = 2% null
  distinctCount: number;
  totalRows: number;
  numericStats?: { min: number; max: number; mean: number; median: number };
  dateRange?: { min: string; max: string };
  patternHint?: string;          // "email", "uuid", "phone", "ssn_format", "currency", "date_iso", "url", etc.
  topPatterns?: string[];        // ["3-letter code", "Full sentence", etc.]
  currencyDetected?: boolean;
  percentageDetected?: boolean;
}

export interface DatasetDomainProfile {
  domain: string;                // "Sales", "HR", "Finance", "Healthcare", etc.
  subDomain?: string;            // "E-Commerce", "Payroll", "SaaS", etc.
  summary: string;               // "This dataset contains employee payroll records..."
  confidence: number;            // 0-1 confidence score
  grain?: string;                // What each row represents: "Order", "Employee", "Transaction", etc.
  grainConfidence?: number;      // 0-1 confidence in the inferred row grain
  grainSource?: 'unique_identifier' | 'composite_identifier' | 'table_name' | 'fallback' | 'user';
  grainEvidence?: string[];      // Privacy-safe reasons for the inferred grain
  themeColor?: string;           // Domain-specific accent color
  columnSemantics: Record<string, ColumnSemantic>;
  /** Set once the column meanings (direction, words) have been written for this profile. */
  meaningsVersion?: number;
  /** True when the meanings were checked against the web for this session. */
  meaningsCheckedOnline?: boolean;
  /** What kind of file this is, as the online check found ("A Square item sales export"). */
  meaningsAbout?: string;
  suggestedQuestionCategories?: string[];
  detectedAt: number;            // Timestamp
}

export interface Dataset {
  relationalCatalog?: import('./services/relationalCatalog').RelationalCatalog;
  sourceTables?: RelatedTable[];
  sourceDatasetId?: string;
  subjectTable?: string;
  standaloneSubject?: boolean;
  fieldLineage?: Record<string, string>;
  fieldOrigins?: Record<string, { table: string; column: string }>;
  id: string;
  name: string;
  rows: Record<string, any>[];
  rawRows?: Record<string, any>[];
  columns: ColumnDefinition[];
  totalRows: number;
  etlLogs: ETLLog[];
  timeContext?: TimeContext;
  dimDate?: DimDateRow[];
  sourceSchema?: SourceSchema;
  /**
   * The original tables, kept UNJOINED, when the source had more than one
   * (multi-sheet workbook or a multi-table connector). `rows` above is the
   * flattened join that the rest of the app works from; these let AI SQL query
   * the real tables instead, so a one-to-many join cannot inflate a total.
   */
  relatedTables?: RelatedTable[];
  /** Untouched source tables retained so mapping changes can safely rerun conversion. */
  rawSourceTables?: RelatedTable[];
  domainProfile?: DatasetDomainProfile;  // AI-generated domain context
  // ── Connection Mode ──
  connectionMode?: ConnectionMode;       // 'import' (default/snapshot) or 'live' (real-time)
  liveConnection?: LiveConnectionInfo;   // Only present when connectionMode === 'live'
  // ── System Correction Directive additions ──
  semanticModel?: import('./services/semanticModel').SemanticModel; // Deterministic semantic model (MANDATORY for analysis)
  /**
   * AI SQL has a richer semantic representation than the legacy analysis
   * model above. It is built from cleaned ETL output, persisted with the
   * dataset, and reused until aiSqlSemanticRevision changes.
   */
  aiSqlSemanticModel?: import('./services/ai-sql/types').SemanticModel;
  aiSqlSemanticRevision?: string;
  /** Cleaning steps the user reversed; re-applied whenever the ETL re-runs. */
  etlOptions?: EtlOptions;
  /** The saved cleaning setup this data was cleaned with, and what differed. */
  cleaningSetup?: AppliedSetup;
  /** The table just before the person's own steps (first rows only), for previews in the steps editor. */
  stepBase?: { rows: Record<string, any>[]; columns: ColumnDefinition[] };
  version?: number;            // Incremented on every re-upload or re-ETL
  createdAt?: number;          // Timestamp of dataset creation
  refreshSchedule?: RefreshSchedule;     // Auto-refresh configuration for live connections
}

/** Dataset-level refresh scheduler configuration */
export interface RefreshSchedule {
  enabled: boolean;
  intervalMs: number;              // Refresh interval in ms (min 300000 = 5min)
  lastRefreshAt?: number;          // Unix timestamp of last successful refresh
  consecutiveFailures?: number;    // Pause scheduler after 3 consecutive failures
}

/** One of the original, unjoined source tables. */
export interface RelatedTable {
  name: string;
  rows: Record<string, any>[];
  columns?: string[];
  /** Typed column contract for normalized source tables. */
  columnDefinitions?: ColumnDefinition[];
  /**
   * A workbook sheet that is not records: a summary made from the other
   * sheets, written notes, or an exact copy. Kept for reference only — never
   * linked, opened as the main view or offered to AI SQL.
   */
  sheetRole?: 'report' | 'notes' | 'copy';
}

export interface SourceSchema {
  tables: SourceTableInfo[];
  joinEdges: SourceJoinEdge[];
  joinLogs: string[];
}

export interface SourceTableInfo {
  name: string;
  rows: number;
  columns: SourceColumnInfo[];
}

export interface SourceColumnInfo {
  name: string;
  dataType: string;
  isPK: boolean;
  isNullable: boolean;
  sourceDataType?: PhysicalDataType;
  normalizedDataType?: PhysicalDataType;
  analyticalRole?: ColumnType;
  parseSuccessRate?: number;
  invalidCount?: number;
  convertedCount?: number;
}

export interface SourceJoinEdge {
  leftColumns?: string[];
  rightColumns?: string[];
  provenance?: 'inferred' | 'user' | 'declared';
  cardinality?: 'many-to-one' | 'one-to-one' | 'one-to-many' | 'many-to-many' | 'unknown';
  confidence?: number;
  evidence?: string[];
  leftTable: string;
  rightTable: string;
  leftColumn: string;
  rightColumn: string;
  type: 'fk' | 'name_match';
}

export enum AggregationType {
  SUM = 'SUM',
  AVG = 'AVG',
  COUNT = 'COUNT',
  MAX = 'MAX',
  MIN = 'MIN',
  COUNT_DISTINCT = 'COUNT_DISTINCT',
  NONE = 'NONE'
}

export enum TimeGrain {
  RAW = 'Raw Date',
  YEAR = 'Year',
  QUARTER = 'Quarter',
  MONTH = 'Month',
  WEEK = 'Week',
  DAY = 'Day'
}

export enum AnalysisType {
  STANDARD = 'Standard',
  RUNNING_TOTAL = 'Running Total',
  PERCENT_TOTAL = '% of Total',
  RANK = 'Rank',
  DIFFERENCE = 'Difference From Previous',
  PERCENT_DIFFERENCE = '% Difference From Previous'
}

export type FormattingConfig = {
  colorMode: 'vibrant' | 'electric' | 'neon' | 'sunset' | 'ocean' | 'blueSequential' | 'greenSequential' | 'purpleSequential' | 'orangeSequential' | 'tealSequential';
  /** Auto follows the question's grouping: time is sequential; categories are discrete. */
  colorEncoding?: 'auto' | 'sequential' | 'discrete';
  /** percent_points: values are already in percent units (12.5 = 12.5%), never rescaled. */
  numberFormat: 'auto' | 'raw' | 'currency_usd' | 'currency_eur' | 'currency_gbp' | 'percent' | 'percent_points' | 'compact';
  fontSize: 'sm' | 'md' | 'lg';
  headerSize: 'sm' | 'md' | 'lg' | 'xl';
  headerBold: boolean;
  headerColor?: string; // Hex color for chart title text
  showLabels: boolean;
  showDataLabels: boolean;
  dataLabelMode?: 'off' | 'primary' | 'all'; // off=hidden, primary=main metric only, all=every dataset
  dataLabelSize?: 'xs' | 'sm' | 'md' | 'lg'; // Independent data label font size
  dataLabelBold?: boolean; // Bold data labels (default: true for backward compat)
  dataLabelColor?: string; // Hex color for data labels (default: '#334155')
  tableCalculations: import('./utils/tableCalculations').TableCalculation[];
  /** Baseline used by row-comparison calculations in the Analytics panel. */
  tableCalculationComparison?: {
    mode: 'previous' | 'selected_value';
    /** String representation of the selected X-axis value. */
    referenceValue?: string;
  };
  movingAvgWindow?: number; // Dynamic window size for moving average (default: 3)
  decimals?: number; // 0, 1, 2, or undefined (auto)
  dateFormat?: 'raw' | 'yyyy-mm-dd' | 'mm/dd/yyyy' | 'month_name_year' | 'month_short_year' | 'month_number' | 'month_name_only';
  axisBold?: boolean;
  axisColor?: string; // Hex color for axis tick labels
  axisLabelSize?: 'xs' | 'sm' | 'md' | 'lg'; // Independent axis tick label font size
  mapLabelContent?: 'value' | 'name' | 'both';
  showAxis?: boolean; // Default to false (hidden) — legacy combined toggle
  showXAxis?: boolean; // Individual X-axis toggle (overrides showAxis when set)
  showYAxis?: boolean; // Individual Y-axis toggle (overrides showAxis when set)
  yAxisFormat?: 'compact' | 'full' | 'short_currency'; // Y-axis tick format: compact ($2.5K), full ($2,500.00), short_currency ($2.5K)
  showGridLines?: boolean; // Toggle grid lines visibility (default: auto based on chart type)
  /** Name the axes (category name and measure name). */
  showAxisTitles?: boolean;
  /** KPI cards: optional target; renders a progress bar towards it. */
  kpiGoal?: number;
  /** A target or budget line on charts of one measure (Question Builder → Add a target). */
  target?: { value: number; label: string; metric: string };
  /** Internal: marks that stored formatting has had the one-off legibility upgrade applied. */
  _legibilityUpgraded?: boolean;
};

export interface ChartConfig {
  color: string;
  colorMode: 'single' | 'sequential' | 'discrete';
  showLabels: boolean;
  showGrid: boolean;
  type: 'bar' | 'horizontalBar' | 'stackedBar' | 'groupedBar' | 'line' | 'curvedLine' | 'steppedLine' | 'area' | 'stackedArea' | 'pie' | 'doughnut' | 'polarArea' | 'radar' | 'scatter' | 'bubble' | 'treemap' | 'waterfall' | 'funnel' | 'lollipop' | 'gauge' | 'kpiCard' | 'map' | 'table' | 'kpi' | 'combo';
  fontSize?: 'sm' | 'md' | 'lg';
  conditionalFormatting?: boolean; // For pos/neg spotlighting

  // New Formatting Options
  xAxisFormat: 'raw' | 'year' | 'month_year' | 'month_name' | 'date_short' | 'day_name';
  yAxisFormat: 'raw' | 'number' | 'currency' | 'compact';
  decimals: number;
}

/** @deprecated Use AlertRule for the new monitoring system */
export interface AlertConfig {
  enabled: boolean;
  threshold: number;
  operator: '>' | '<';
  color: string;
}

// ─── Monitoring Alert System Types ──────────────────────────────
export type AlertSeverity = 'critical' | 'warning' | 'info';
export type AlertStatus = 'active' | 'snoozed' | 'resolved' | 'disabled';

export type AlertTimeRange =
  | { type: 'today' }
  | { type: 'yesterday' }
  | { type: 'last_n_days'; value: number }
  | { type: 'this_month' }
  | { type: 'this_quarter' }
  | { type: 'this_year' }
  | { type: 'all_time' };

export type AlertCondition =
  | { type: 'threshold'; operator: '>' | '<' | '>=' | '<=' | '==' | '!='; value: number }
  | { type: 'trend'; direction: 'increases' | 'decreases'; changePercent: number;
      comparisonPeriod: 'previous_day' | 'previous_week' | 'previous_month' | 'previous_quarter' };

export interface AlertRule {
  id: string;
  name: string;
  description?: string;
  severity: AlertSeverity;
  status: AlertStatus;
  // What to monitor (QueryPlan-compatible)
  datasetId: string;
  datasetName: string;
  metric: string;
  aggregation: 'SUM' | 'AVG' | 'COUNT' | 'COUNT_DISTINCT' | 'MIN' | 'MAX';
  // Dimension scope (optional filters)
  filters?: { column: string; operator: string; value: string }[];
  // Time range
  timeRange: AlertTimeRange;
  // Condition
  condition: AlertCondition;
  // Metadata
  createdAt: number;
  updatedAt: number;
  lastEvaluatedAt?: number;
  lastTriggeredAt?: number;
  lastValue?: number;
  snoozedUntil?: number;
  // UI
  icon?: string;
  color?: string;
}

export interface AlertEvent {
  id: string;
  ruleId: string;
  ruleName: string;
  severity: AlertSeverity;
  triggeredAt: number;
  currentValue: number;
  previousValue?: number;
  thresholdValue?: number;
  changePercent?: number;
  message: string;
  acknowledged: boolean;
  acknowledgedAt?: number;
}

export interface DateFilter {
  column: string; // Date column name (e.g., 'order_date')
  timeGrain: 'minute' | 'hour' | 'year' | 'quarter' | 'month' | 'week' | 'day';
  values: string[]; // Selected values (e.g., ['2023', '2024'] or ['2023-Q1', '2023-Q2'])
}

export interface QueryConfig {
  metric: string;
  dimension: string;
  aggregation: AggregationType;
  timeGrain: TimeGrain;
  analysisType: AnalysisType;
  limit?: number; // Top N
  sort?: 'desc' | 'asc' | 'oldest' | 'newest';

  // Persisted UI State
  chartType?: 'bar' | 'line' | 'pie' | 'doughnut' | 'polarArea' | 'radar' | 'treemap' | 'scatter' | 'bubble' | 'area' | 'combo' | 'map' | 'kpi' | 'table';
  questionLabel?: string;
  filters?: Record<string, string[]>; // Map of Dimension -> Valid Values
  measureFilters?: Array<{ column: string; operator: string; value: number }>; // Numeric filters
  dateFilters?: DateFilter[]; // Hierarchical date filters
  alert?: AlertConfig;
  chart?: ChartConfig;
  asOfDate?: string; // ISO Date YYYY-MM-DD - Universal Time Anchor
  includeZeroValues?: boolean; // For finding "unsold" items
  comparison?: 'none' | 'previous_period' | 'same_period_last_year' | 'same_period_last_n';
  comparisonMode?: 'total' | 'trend'; // total = side-by-side bars, trend = dual-line overlay
  comparisonGrain?: 'day' | 'week' | 'month' | 'quarter' | 'year'; // grain for trend mode
  comparisonOffset?: number; // For same_period_last_n: how many grains back (default 1)
  chartStyle?: 'vertical' | 'horizontal' | 'stacked' | 'normalized'; // Style variations for Bar/Area/Line
  secondaryMetrics?: string[]; // Additional metrics to overlay (e.g., profit alongside revenue)
  /** Series key → column naming each point (shown in the tooltip), e.g. highest_sales → highest_product. */
  pointLabelKeys?: Record<string, string>;
  axisMode?: 'auto' | 'single' | 'dual' | 'blended'; // How to handle Y axes for multi-metric
  secondaryMetricVisuals?: Record<string, string>; // Per-metric visual type: { 'quantity': 'bar', 'discount': 'area' }
  /** What kind of number each plotted column is, when known for sure (from the SQL): a percentage already ×100, or a fraction to show as %. */
  seriesFormats?: Record<string, 'percent' | 'percent_points'>;
  secondaryMetricAggregations?: Record<string, string>; // Per-metric aggregation: { 'quantity': 'SUM', 'discount': 'AVG' }
  /** Internal semantic contract: ratio metric -> denominator/weight column. */
  metricWeightColumns?: Record<string, string>;
  secondaryDimensions?: string[]; // Additional grouping dimensions (e.g., ['region', 'category'])
  tableCalculations?: string[]; // Table calculations to apply post-aggregation (e.g., pct_change, diff_from_prev)
  movingAvgWindow?: number; // Periods in a moving average (default 3)
  asOfDateFixed?: boolean; // The user set the "as of" date: a saved card keeps it

  // Deterministic Engine
  questionId?: string;
  /** Verified AI SQL retained when a pinned result is reopened in Builder. */
  aiSql?: string;
  semanticRoles?: Record<string, string>;
  timeFilter?: string;
}

export interface AnalysisResult {
  /** Cloud definitions have no cached answers; rebuild from a local dataset. */
  needsLocalData?: boolean;
  data: any[];
  xKey: string;
  yKey: string;
  yLabel: string;
  insight: string;
  sql: string; // Generated SQL query (base — no table calculations)
  calculatedSql?: string; // Enriched SQL with table calculations (CTE + window functions)
  config: QueryConfig;
  error?: string; // If mapping failed
  /** Plain-English notes when the engine had to answer differently from what was asked. */
  notices?: string[];
  kpi?: number | string; // Optional override for the main KPI number
  /** Legacy dashboard compatibility; new results use `vis` and config.chartType. */
  chartType?: QueryConfig['chartType'];
  xAxis?: string;
  yAxis?: string;
  xLabel?: string;
  vis?: ChartConfig['type']; // Recommended visualization
  formatting?: FormattingConfig; // Per-item formatting (preserved when pinning)
  visualizationMode?: 'auto' | 'grid' | 'combined'; // Preserves a Builder facet/combined choice when pinned
  growth?: { diff: number; pct: number }; // Metadata for toggle
  /** A comparison's two periods worked out as a whole, not added up from the groups shown. */
  comparisonTotals?: { now: number | null; before: number | null };
  /** The dates of the earlier period. */
  comparisonDates?: { start: string; end: string };
  /** The number worked out over everything the filters keep, not from the groups shown (an average is not the average of averages). */
  overall?: number | null;
  /** Every group, when the answer lists only the top or bottom N (shares and ranks need them all). */
  allGroups?: any[];
  secondaryYKeys?: string[]; // Additional metric keys in data rows (e.g., ['profit', 'quantity'])
  axisMode?: 'single' | 'dual' | 'blended'; // Recommended axis mode for multi-metric
  validation?: {
    pre: { status: 'valid' | 'warning' | 'error'; summary: string; checks: { name: string; status: 'pass' | 'warn' | 'fail'; message: string }[] };
    sql: { status: 'valid' | 'warning' | 'error'; summary: string; checks: { name: string; status: 'pass' | 'warn' | 'fail'; message: string }[] };
    post: { status: 'valid' | 'warning' | 'error'; summary: string; checks: { name: string; status: 'pass' | 'warn' | 'fail'; message: string }[] };
  };
  queryConfig?: any; // Fix #8: Original query config for dashboard re-evaluation
  /** Auto-analysis card: recomputed from this spec on refresh and under dashboard filters. */
  autoAnalysis?: import('./services/autoAnalysis/analyzers').AutoCardSpec;
  /**
   * Stable, local refresh recipe for a visual produced by AI SQL. Dashboard
   * refresh must re-execute the verified SQL and rebuild its chart-shaped
   * result; treating it as a one-metric Question Builder query loses
   * multi-measure comparisons, calculated columns and series metadata.
   */
  aiSqlRefresh?: {
    version: 1;
    source: 'ai-sql';
    question: string;
    sql: string;
    plan: import('./services/ai-sql/types').AnalysisPlan;
    chart: import('./services/ai-sql/types').ChartRecommendation;
  };
  // ── System Correction Directive additions ──
  confidence?: number;         // 0-1 confidence score (reduced for inferred joins, high nulls, etc.)
  warnings?: string[];         // Human-readable warnings ("Join inferred", "Aggregation defaulted", etc.)
  explainability?: {           // Traceable computation explanation
    metric: string;            // e.g., "revenue"
    aggregation: string;       // e.g., "SUM"
    sourceColumn: string;      // e.g., "total_sales"
    dimension: string;         // e.g., "region"
    filtersApplied: string[];  // e.g., ["year = 2024", "region IN ('North', 'South')"]
    rowsProcessed: number;     // How many rows were aggregated
  };
}

export interface DashboardItem {
  id: string;
  title: string;
  result: AnalysisResult;
  width: 'full' | 'half';
  pinnedAt?: number; // Fix #8: Timestamp of last pin/refresh
  datasetId?: string;   // ID of dataset this card was pinned from
  datasetName?: string; // Human-readable dataset name for badges
  // ── System Correction Directive additions ──
  datasetVersion?: number; // Version of dataset when this item was pinned (mismatch → stale warning)
  /** When true this card ignores all dashboard-level global filters */
  ignoreGlobalFilter?: boolean;
  /** One-line explanation shown under the title (auto-analysis findings). */
  note?: string;
}

export interface DashboardDefinition {
  id: string;
  name: string;
  items: DashboardItem[];
  layout: any[] | null;
  filters: any[];
  createdAt: number;
  /** True when produced by the opt-in "Build my dashboard" action. Lets a rebuild
   *  find and replace the previous auto-Overview instead of stacking a duplicate. */
  autoGenerated?: boolean;
  /** The dataset this auto-Overview was built from (for idempotent rebuilds). */
  sourceDatasetId?: string;
  /** Executive summary sentences shown above an auto-built dashboard. */
  summary?: string[];
  /** Data caveats shown with the summary (incomplete periods, missing values). */
  summaryNotes?: string[];
}

export interface Connector {
  id: string;
  name: string;
  icon: string;
  status: 'connected' | 'disconnected' | 'configuring';
}

export type QuestionGrain = 'order' | 'item' | 'customer' | 'any' | 'day' | 'week' | 'month' | 'quarter' | 'year';

export type EvalType = 'ranking' | 'comparison' | 'trend' | 'kpi' | 'percentOfTotal' | 'movingAvg' | 'runningTotal' | 'custom';

export interface QuestionTemplate {
  id: string;
  category: string;
  question: string;
  // Registry fields
  req: string[];
  grain: QuestionGrain;
  sql: string;
  vis: ChartConfig['type'];
  // Optional: explicit evaluation type for custom questions
  evalType?: EvalType;
  // Is this a custom (user-created) question?
  isCustom?: boolean;
  // Domain tag — "Sales", "HR", "Finance", "Healthcare", etc. (undefined = universal/Sales)
  domain?: string;
  // Domain-aware aggregation — tells the engine HOW to aggregate the metric column
  // e.g., rates/percentages should use AVG, counts should use COUNT_DISTINCT, amounts should use SUM
  defaultAgg?: 'SUM' | 'AVG' | 'COUNT' | 'COUNT_DISTINCT' | 'MIN' | 'MAX';
  // Display format hint — tells the renderer how to format the result number
  numberFormat?: 'currency' | 'percent' | 'raw' | 'count' | 'score' | 'ratio';
  // Parameterized SQL template with semantic placeholders ({entity_id}, {dept}, {salary}, etc.)
  // Resolved at runtime by sqlTemplateResolver.ts
  sqlTemplate?: string;
}

export interface ColumnProfile {
  name: string;
  type: ColumnType;
  uniqueCount: number;
  nullCount: number;
  topValues: { value: string, count: number }[];
  min?: number;
  max?: number;
  avg?: number;
}

// --- NEW SEMANTIC TYPES ---
export type SchemaType = 'flat' | 'shopify_like' | 'woocommerce_hpos';

export interface CanonicalMapping {
  schemaType: SchemaType;
  fields: Record<string, string>; // role (e.g. 'revenue') -> column name (e.g. 'total_sales')
  missingFields: string[];
}

export interface QuestionBuilderState {
  metric: string;     // e.g. "revenue"
  dimension: string;  // e.g. "product_name"
  timeGrain: string;  // e.g. "month"
  msg: string;        // Constructed sentence
}

export enum Tab {
  UPLOAD = 'UPLOAD',
  COLUMN_MAPPING = 'COLUMN_MAPPING',
  DASHBOARD = 'DASHBOARD',
  BUILDER = 'BUILDER',
  WORKBENCH = 'WORKBENCH',
  DATA = 'DATA',
  ETL = 'ETL',
  DATA_STUDIO = 'DATA_STUDIO',
  SCHEMA = 'SCHEMA',
  CONNECTORS = 'CONNECTORS',
  NLQ = 'NLQ',
  AI_SQL = 'AI_SQL',
  CUSTOM_QUESTIONS = 'CUSTOM_QUESTIONS',
  DATASET_SUMMARY = 'DATASET_SUMMARY',
  SMART_QUESTIONS = 'SMART_QUESTIONS',
  ALERTS = 'ALERTS',
  VISUAL_PREVIEW = 'VISUAL_PREVIEW',
  DERIVED_COLUMNS = 'DERIVED_COLUMNS',
  USER_INSIGHTS = 'USER_INSIGHTS',
  BENCHMARK = 'BENCHMARK',
  AI_SQL_ENGINES = 'AI_SQL_ENGINES',
  QUICK_INSIGHTS = 'QUICK_INSIGHTS',
  LEGAL = 'LEGAL',
  GAME = 'GAME'
}

// ─── Authentication & RBAC ───────────────────────────────────────
export enum UserRole {
  ADMIN = 'ADMIN',
  CONTRIBUTOR = 'CONTRIBUTOR',
  VIEWER = 'VIEWER'
}

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  passwordHash: string; // simple hash for frontend-only auth
  createdAt: number;
  avatar?: string; // initials-based avatar color
  aiSqlUsage?: {
    count: number;           // Number of AI SQL queries used in current 24h window
    windowStart: number;     // Unix timestamp of when the 24h window started
  };
}
