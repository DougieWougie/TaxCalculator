/**
 * UK Ex-Military Pension & Salary Tax Calculation Engine
 * Tax Years 2025-26 & 2026-27
 *
 * Sources:
 * - Scottish rates: gov.scot/publications/scottish-income-tax-rates-and-bands
 * - English rates: gov.uk/income-tax-rates
 * - NI rates: gov.uk/national-insurance-rates-letters
 */

export type TaxRegion = 'scottish' | 'english';
export type TaxYear = '2025-26' | '2026-27';

export interface TaxBand {
  name: string;
  threshold: number;    // exclusive lower bound — last pound of the PREVIOUS band (or 0)
  upperBound: number;
  rate: number;
}

export interface TaxBreakdownBand {
  name: string;
  taxableInBand: number;
  rate: number;
  tax: number;
}

export interface NIBreakdownBand {
  name: string;
  earningsInBand: number;
  rate: number;
  contribution: number;
}

export interface PostTaxDeduction {
  name: string;
  amount: number;
}

// --- Tax Code Parsing ---

export type TaxCodeType =
  | 'cumulative'  // Standard code with PA (e.g. 1257L)
  | 'K'           // K code — adds to taxable income
  | 'BR'          // All at basic rate
  | 'D0'          // All at higher/intermediate rate
  | 'D1'          // All at additional/higher rate
  | 'D2'          // Scottish advanced rate
  | 'D3'          // Scottish top rate
  | 'NT'          // No tax
  | '0T';         // Zero personal allowance

export interface TaxCodeInfo {
  raw: string;
  type: TaxCodeType;
  personalAllowance: number;   // PA granted by this code
  kAdjustment: number;         // Extra income added for K codes
  isScottish: boolean;         // S prefix (or Scottish-only D2/D3) detected
  isWelsh: boolean;            // C prefix detected
  isNonCumulative: boolean;    // W1 / M1 / X emergency indicator detected
  isValid: boolean;
}

/**
 * Parse a UK tax code string into structured info.
 *
 * Examples: 1257L, S1257L, C1257L, BR, SBR, D0, SD1, SD2, K100, 0T, NT, 1257L W1, 1257LM1, 1257LX
 */
export function parseTaxCode(code: string): TaxCodeInfo {
  const raw = code.trim().toUpperCase().replace(/\s+/g, ' ');
  const invalid: TaxCodeInfo = {
    raw,
    type: 'cumulative',
    personalAllowance: 0,
    kAdjustment: 0,
    isScottish: false,
    isWelsh: false,
    isNonCumulative: false,
    isValid: false,
  };

  if (!raw) return invalid;

  // Strip trailing non-cumulative (Week 1 / Month 1) indicators: W1, M1, W1/M1, W1M1, X
  let stripped = raw;
  let isNonCumulative = false;
  const nonCumMatch = stripped.match(/^(.*?)\s*(?:W1\s*\/?\s*M1|M1\s*\/?\s*W1|W1|M1|X)$/);
  if (nonCumMatch && nonCumMatch[1]) {
    stripped = nonCumMatch[1].trim();
    isNonCumulative = true;
  }

  // Collapse any remaining spaces (e.g. "S 1257L" -> "S1257L")
  stripped = stripped.replace(/\s+/g, '');
  if (!stripped) return invalid;

  // Strip S (Scottish) or C (Welsh) prefix
  let isScottish = false;
  let isWelsh = false;
  if (stripped.startsWith('S')) {
    isScottish = true;
    stripped = stripped.slice(1);
  } else if (stripped.startsWith('C')) {
    isWelsh = true;
    stripped = stripped.slice(1);
  }

  // Flat-rate codes
  if (stripped === 'NT') {
    if (isScottish || isWelsh) return invalid; // HMRC NT has no regional prefix
    return { raw, type: 'NT', personalAllowance: 0, kAdjustment: 0, isScottish: false, isWelsh: false, isNonCumulative, isValid: true };
  }
  if (stripped === 'BR') {
    return { raw, type: 'BR', personalAllowance: 0, kAdjustment: 0, isScottish, isWelsh, isNonCumulative, isValid: true };
  }
  if (stripped === 'D0') {
    return { raw, type: 'D0', personalAllowance: 0, kAdjustment: 0, isScottish, isWelsh, isNonCumulative, isValid: true };
  }
  if (stripped === 'D1') {
    return { raw, type: 'D1', personalAllowance: 0, kAdjustment: 0, isScottish, isWelsh, isNonCumulative, isValid: true };
  }
  // D2 (45% Advanced) and D3 (48% Top) exist only in Scotland — never in Wales/rUK
  if (stripped === 'D2') {
    if (isWelsh) return invalid;
    return { raw, type: 'D2', personalAllowance: 0, kAdjustment: 0, isScottish: true, isWelsh: false, isNonCumulative, isValid: true };
  }
  if (stripped === 'D3') {
    if (isWelsh) return invalid;
    return { raw, type: 'D3', personalAllowance: 0, kAdjustment: 0, isScottish: true, isWelsh: false, isNonCumulative, isValid: true };
  }
  if (stripped === '0T') {
    return { raw, type: '0T', personalAllowance: 0, kAdjustment: 0, isScottish, isWelsh, isNonCumulative, isValid: true };
  }

  // K code: K followed by digits
  const kMatch = stripped.match(/^K(\d+)$/);
  if (kMatch) {
    return {
      raw,
      type: 'K',
      personalAllowance: 0,
      kAdjustment: parseInt(kMatch[1], 10) * 10,
      isScottish,
      isWelsh,
      isNonCumulative,
      isValid: true,
    };
  }

  // Standard cumulative code: digits followed by a suffix letter (L, M, N, T, Y)
  const stdMatch = stripped.match(/^(\d+)[LMNTY]$/);
  if (stdMatch) {
    return {
      raw,
      type: 'cumulative',
      personalAllowance: parseInt(stdMatch[1], 10) * 10,
      kAdjustment: 0,
      isScottish,
      isWelsh,
      isNonCumulative,
      isValid: true,
    };
  }

  return invalid;
}

/**
 * Resolve the effective tax region for a parsed tax code:
 * - 'S' prefix (or D2/D3) forces Scottish bands/rates
 * - 'C' prefix (Welsh) forces English/Welsh/NI bands/rates
 * - Unprefixed codes fall back to the selected UI region
 */
export function getEffectiveRegion(code: TaxCodeInfo, fallbackRegion: TaxRegion): TaxRegion {
  if (code.isScottish) return 'scottish';
  if (code.isWelsh) return 'english';
  return fallbackRegion;
}

/**
 * Get the flat rate for a flat-rate tax code.
 * Returns the single rate at which ALL income is taxed.
 */
export function getFlatRate(type: TaxCodeType, region: TaxRegion): number {
  if (type === 'NT') return 0;
  if (type === 'D2') return 0.45; // Scottish advanced rate
  if (type === 'D3') return 0.48; // Scottish top rate

  if (region === 'scottish') {
    switch (type) {
      case 'BR': return 0.20;  // Scottish basic
      case 'D0': return 0.21;  // Scottish intermediate
      case 'D1': return 0.42;  // Scottish higher
      default: return 0;
    }
  }

  // English/Welsh/NI
  switch (type) {
    case 'BR': return 0.20;
    case 'D0': return 0.40;
    case 'D1': return 0.45;
    default: return 0;
  }
}

function isFlatRateCode(code: TaxCodeInfo): boolean {
  return (
    code.type === 'NT' ||
    code.type === 'BR' ||
    code.type === 'D0' ||
    code.type === 'D1' ||
    code.type === 'D2' ||
    code.type === 'D3'
  );
}

/**
 * Calculate income tax on a single income source using a parsed tax code.
 */
function calculateTaxWithCode(
  income: number,
  code: TaxCodeInfo,
  region: TaxRegion,
  taxYear: TaxYear = '2025-26',
): { total: number; breakdown: TaxBreakdownBand[] } {
  if (income <= 0) return { total: 0, breakdown: [] };

  const effectiveRegion = getEffectiveRegion(code, region);

  // NT = no tax
  if (code.type === 'NT') {
    return { total: 0, breakdown: [{ name: 'NT (No Tax)', taxableInBand: income, rate: 0, tax: 0 }] };
  }

  // Flat-rate codes (BR, D0, D1, D2, D3)
  if (isFlatRateCode(code)) {
    const rate = getFlatRate(code.type, effectiveRegion);
    const tax = income * rate;
    const label = `${code.type} Flat Rate`;
    return { total: tax, breakdown: [{ name: label, taxableInBand: income, rate, tax }] };
  }

  // K code: add kAdjustment to taxable income, no PA.
  // NOTE: HMRC caps K-code tax at 50% of pay in the relevant period (weekly/monthly).
  // This annual calculator does not implement the cap — accept it as a documented gap.
  if (code.type === 'K') {
    const adjustedIncome = income + code.kAdjustment;
    return calculateIncomeTax(adjustedIncome, effectiveRegion, 0, taxYear);
  }

  // 0T: zero personal allowance
  if (code.type === '0T') {
    return calculateIncomeTax(income, effectiveRegion, 0, taxYear);
  }

  // Cumulative (standard): use the PA from the code
  return calculateIncomeTax(income, effectiveRegion, code.personalAllowance, taxYear);
}

// --- End Tax Code Parsing ---

export interface CalculationInput {
  annualSalary: number;
  salarySacrifice: number;
  pensionContribution: number;
  employerPension: number;
  militaryPension: number;
  postTaxDeductions: PostTaxDeduction[];
  taxRegion: TaxRegion;
  employmentTaxCode: string;
  militaryPensionTaxCode: string;
  taxYear?: TaxYear;
}

export interface CalculationResult {
  // Annual figures
  grossSalary: number;
  totalSalarySacrifice: number;
  pensionContribution: number;
  otherSalarySacrifice: number;
  taxableEmploymentIncome: number;
  militaryPension: number;
  totalTaxableIncome: number;
  personalAllowance: number;
  incomeTax: number;
  nationalInsurance: number;
  employmentIncomeTax: number;
  militaryPensionTax: number;
  totalDeductions: number;
  netAnnualIncome: number;

  // Employer pension & tax/NI saving from employee salary-sacrifice pension
  employerPension: number;
  totalPensionPot: number;
  pensionTaxSaving: number;

  // Post-tax deductions
  postTaxDeductions: PostTaxDeduction[];
  totalPostTaxDeductions: number;

  // Tax code info
  employmentTaxCodeInfo: TaxCodeInfo | null;
  militaryTaxCodeInfo: TaxCodeInfo | null;
  usingTaxCodes: boolean;

  // Breakdowns
  taxBreakdown: TaxBreakdownBand[];
  niBreakdown: NIBreakdownBand[];
  employmentTaxBreakdown: TaxBreakdownBand[];
  militaryTaxBreakdown: TaxBreakdownBand[];
  effectiveTaxRate: number;
  marginalTaxRate: number;
}

// Personal Allowance (frozen at £12,570 for 2025-26 and 2026-27)
export const BASE_PERSONAL_ALLOWANCE = 12_570;
export const PA_TAPER_THRESHOLD = 100_000;

// Scottish Income Tax Bands 2025-26 (published gross thresholds assuming standard PA; £125,140 assumes £0 PA)
export const SCOTTISH_TAX_BANDS: TaxBand[] = [
  { name: 'Starter Rate',       threshold: 12_570,  upperBound: 15_397,   rate: 0.19 },
  { name: 'Basic Rate',         threshold: 15_397,  upperBound: 27_491,   rate: 0.20 },
  { name: 'Intermediate Rate',  threshold: 27_491,  upperBound: 43_662,   rate: 0.21 },
  { name: 'Higher Rate',        threshold: 43_662,  upperBound: 75_000,   rate: 0.42 },
  { name: 'Advanced Rate',      threshold: 75_000,  upperBound: 125_140,  rate: 0.45 },
  { name: 'Top Rate',           threshold: 125_140, upperBound: Infinity, rate: 0.48 },
];

// Scottish Income Tax Bands 2026-27 (Starter & Basic upper bounds increased; Higher+ frozen)
export const SCOTTISH_TAX_BANDS_2026_27: TaxBand[] = [
  { name: 'Starter Rate',       threshold: 12_570,  upperBound: 16_537,   rate: 0.19 },
  { name: 'Basic Rate',         threshold: 16_537,  upperBound: 29_526,   rate: 0.20 },
  { name: 'Intermediate Rate',  threshold: 29_526,  upperBound: 43_662,   rate: 0.21 },
  { name: 'Higher Rate',        threshold: 43_662,  upperBound: 75_000,   rate: 0.42 },
  { name: 'Advanced Rate',      threshold: 75_000,  upperBound: 125_140,  rate: 0.45 },
  { name: 'Top Rate',           threshold: 125_140, upperBound: Infinity, rate: 0.48 },
];

// English/Welsh/NI Income Tax Bands (identical for 2025-26 and 2026-27)
export const ENGLISH_TAX_BANDS: TaxBand[] = [
  { name: 'Basic Rate',         threshold: 12_570,  upperBound: 50_270,   rate: 0.20 },
  { name: 'Higher Rate',        threshold: 50_270,  upperBound: 125_140,  rate: 0.40 },
  { name: 'Additional Rate',    threshold: 125_140, upperBound: Infinity, rate: 0.45 },
];

export function getBaseTaxBands(region: TaxRegion, taxYear: TaxYear = '2025-26'): TaxBand[] {
  if (region === 'english') return ENGLISH_TAX_BANDS;
  return taxYear === '2026-27' ? SCOTTISH_TAX_BANDS_2026_27 : SCOTTISH_TAX_BANDS;
}

// Employee National Insurance Bands 2025-26 & 2026-27 (Class 1 Category A)
const NI_BANDS: { name: string; threshold: number; upperBound: number; rate: number }[] = [
  { name: 'Below Primary Threshold', threshold: 0,      upperBound: 12_570,   rate: 0    },
  { name: 'Main Rate',               threshold: 12_570, upperBound: 50_270,   rate: 0.08 },
  { name: 'Upper Rate',              threshold: 50_270, upperBound: Infinity, rate: 0.02  },
];

function calculatePersonalAllowance(totalIncome: number): number {
  if (totalIncome <= PA_TAPER_THRESHOLD) {
    return BASE_PERSONAL_ALLOWANCE;
  }
  const excess = totalIncome - PA_TAPER_THRESHOLD;
  const reduction = Math.floor(excess / 2);
  return Math.max(0, BASE_PERSONAL_ALLOWANCE - reduction);
}

// Gross income at which the PA is fully tapered away; also the statutory
// taxable-income Higher/Advanced Rate Limit (£125,140 above PA).
const PA_TAPER_END = 125_140;

/**
 * Build the effective gross-income tax bands for a given region, personal allowance,
 * and tax year. Returns a new array; does not mutate exported band constants.
 *
 * Statutory UK tax bands are fixed slices of *taxable* income (income above PA).
 * In published tables, boundaries below £125,140 include the £12,570 standard PA,
 * whereas £125,140 is already a pure taxable-income limit (since PA is £0 at £125,140).
 * Converting each published boundary to taxable income and adding `personalAllowance`
 * preserves exact statutory widths for all tapered, untapered, 0T, K, and custom L codes.
 */
function buildTaxBands(
  region: TaxRegion,
  personalAllowance: number,
  taxYear: TaxYear = '2025-26',
): TaxBand[] {
  const base = getBaseTaxBands(region, taxYear);
  const toTaxableBound = (bound: number) => {
    if (bound === Infinity) return Infinity;
    return bound >= PA_TAPER_END ? bound : bound - BASE_PERSONAL_ALLOWANCE;
  };
  return base.map((band) => ({
    ...band,
    threshold: toTaxableBound(band.threshold) + personalAllowance,
    upperBound: toTaxableBound(band.upperBound) + personalAllowance,
  }));
}

/**
 * Calculate tax on a slice of taxable income [taxableOffset, taxableOffset + taxableAmount]
 * against the statutory 0-PA taxable bands.
 */
function calculateTaxableSlice(
  taxableOffset: number,
  taxableAmount: number,
  region: TaxRegion,
  taxYear: TaxYear = '2025-26',
): { total: number; breakdown: TaxBreakdownBand[] } {
  if (taxableAmount <= 0) return { total: 0, breakdown: [] };

  const bands = buildTaxBands(region, 0, taxYear);
  const sliceStart = Math.max(0, taxableOffset);
  const sliceEnd = sliceStart + taxableAmount;

  let totalTax = 0;
  const breakdown: TaxBreakdownBand[] = [];

  for (const band of bands) {
    if (sliceEnd <= band.threshold) break;
    if (sliceStart >= band.upperBound) continue;

    const taxableInBand = Math.min(sliceEnd, band.upperBound) - Math.max(sliceStart, band.threshold);
    if (taxableInBand <= 0) continue;

    const tax = taxableInBand * band.rate;
    totalTax += tax;
    breakdown.push({
      name: band.name,
      taxableInBand,
      rate: band.rate,
      tax,
    });
  }

  return { total: totalTax, breakdown };
}

function calculateIncomeTax(
  income: number,
  region: TaxRegion,
  personalAllowance: number,
  taxYear: TaxYear = '2025-26',
): { total: number; breakdown: TaxBreakdownBand[] } {
  if (income <= personalAllowance) return { total: 0, breakdown: [] };
  return calculateTaxableSlice(0, income - personalAllowance, region, taxYear);
}

function calculateNI(
  employmentIncome: number
): { total: number; breakdown: NIBreakdownBand[] } {
  let totalNI = 0;
  const breakdown: NIBreakdownBand[] = [];

  for (const band of NI_BANDS) {
    if (employmentIncome <= band.threshold) break;
    const earningsInBand =
      Math.min(employmentIncome, band.upperBound) - band.threshold;
    if (earningsInBand <= 0) continue;

    const contribution = earningsInBand * band.rate;
    totalNI += contribution;
    breakdown.push({
      name: band.name,
      earningsInBand,
      rate: band.rate,
      contribution,
    });
  }

  return { total: totalNI, breakdown };
}

function getBandRateAtIncome(
  income: number,
  region: TaxRegion,
  personalAllowance: number,
  taxYear: TaxYear = '2025-26',
): number {
  if (income <= personalAllowance) return 0;
  const bands = buildTaxBands(region, personalAllowance, taxYear);
  for (const band of bands) {
    if (income > band.threshold && income <= band.upperBound) {
      return band.rate;
    }
  }
  return 0;
}

function getMarginalTaxRate(
  totalIncome: number,
  region: TaxRegion,
  taxYear: TaxYear = '2025-26',
): number {
  if (totalIncome <= 0) return 0;

  // At or above £125,140 PA is completely tapered to £0, so there is no further PA loss
  // and income sits in the Top / Additional Rate band.
  if (totalIncome >= PA_TAPER_END) {
    const bands = getBaseTaxBands(region, taxYear);
    return bands[bands.length - 1].rate;
  }

  const personalAllowance = calculatePersonalAllowance(totalIncome);
  let marginalRate = getBandRateAtIncome(totalIncome, region, personalAllowance, taxYear);

  // PA taper zone (£100,000 < income < £125,140): for every £2 earned above £100k,
  // £1 of PA is lost, giving an effective marginal rate of rate * 1.5.
  if (totalIncome > PA_TAPER_THRESHOLD && totalIncome < PA_TAPER_END) {
    marginalRate = marginalRate * 1.5;
  }

  return marginalRate;
}

function getMarginalRateWithCode(
  income: number,
  code: TaxCodeInfo,
  fallbackRegion: TaxRegion,
  taxYear: TaxYear = '2025-26',
): number {
  if (income <= 0 && code.type !== 'K') return 0;
  const effectiveRegion = getEffectiveRegion(code, fallbackRegion);
  if (code.type === 'NT') return 0;
  if (isFlatRateCode(code)) return getFlatRate(code.type, effectiveRegion);
  if (code.type === 'K') {
    return getBandRateAtIncome(income + code.kAdjustment, effectiveRegion, 0, taxYear);
  }
  if (code.type === '0T') {
    return getBandRateAtIncome(income, effectiveRegion, 0, taxYear);
  }
  return getBandRateAtIncome(income, effectiveRegion, code.personalAllowance, taxYear);
}

/**
 * Internal representation of a taxable income stream. Employment is NI-liable;
 * pension streams (military, occupational) are not. Salary sacrifice and pension
 * contributions reduce the first NI-liable source only — you cannot salary-sacrifice
 * a pension income stream.
 */
interface IncomeSource {
  label: 'employment' | 'military';
  amount: number;
  code: TaxCodeInfo | null;
  niLiable: boolean;
}

function buildSources(input: CalculationInput, taxableEmploymentIncome: number): IncomeSource[] {
  const empCode = input.employmentTaxCode ? parseTaxCode(input.employmentTaxCode) : null;
  const milCode = input.militaryPensionTaxCode ? parseTaxCode(input.militaryPensionTaxCode) : null;

  const sources: IncomeSource[] = [
    {
      label: 'employment',
      amount: taxableEmploymentIncome,
      code: empCode && empCode.isValid ? empCode : null,
      niLiable: true,
    },
  ];

  if (input.militaryPension > 0) {
    sources.push({
      label: 'military',
      amount: input.militaryPension,
      code: milCode && milCode.isValid ? milCode : null,
      niLiable: false,
    });
  }

  return sources;
}

/**
 * Split a combined band-level breakdown across ordered income sources.
 * Earlier sources fill each band first; later sources fill the remainder.
 * Used when no per-source tax codes apply and we run a single combined calc.
 */
function splitBreakdownAcrossSources(
  combined: TaxBreakdownBand[],
  sourceAmounts: number[],
): TaxBreakdownBand[][] {
  const perSource: TaxBreakdownBand[][] = sourceAmounts.map(() => []);
  const remaining = [...sourceAmounts];

  for (const band of combined) {
    let bandLeft = band.taxableInBand;
    for (let i = 0; i < remaining.length && bandLeft > 0; i++) {
      const take = Math.min(bandLeft, remaining[i]);
      if (take > 0) {
        perSource[i].push({
          name: band.name,
          taxableInBand: take,
          rate: band.rate,
          tax: take * band.rate,
        });
        remaining[i] -= take;
        bandLeft -= take;
      }
    }
  }

  return perSource;
}

export function calculate(input: CalculationInput): CalculationResult {
  const {
    annualSalary,
    salarySacrifice,
    pensionContribution,
    employerPension,
    militaryPension,
    postTaxDeductions,
    taxRegion,
    taxYear = '2025-26',
  } = input;

  // Clamp pre-tax salary sacrifice + pension to gross employment salary so
  // employment deductions can never go negative or eat into military pension.
  const clampedSalary = Math.max(0, annualSalary);
  const effectiveOtherSacrifice = Math.min(clampedSalary, Math.max(0, salarySacrifice));
  const effectivePension = Math.min(
    Math.max(0, clampedSalary - effectiveOtherSacrifice),
    Math.max(0, pensionContribution),
  );
  const totalSalarySacrifice = effectiveOtherSacrifice + effectivePension;
  const taxableEmploymentIncome = clampedSalary - totalSalarySacrifice;
  const totalTaxableIncome = taxableEmploymentIncome + militaryPension;

  const sources = buildSources(input, taxableEmploymentIncome);
  const usingTaxCodes = sources.some((s) => s.code !== null);

  // Statutory personal allowance tapered against combined taxable income.
  const statutoryPersonalAllowance = calculatePersonalAllowance(totalTaxableIncome);

  let employmentIncomeTax = 0;
  let militaryPensionTax = 0;
  let employmentTaxBreakdown: TaxBreakdownBand[] = [];
  let militaryTaxBreakdown: TaxBreakdownBand[] = [];
  let effectivePersonalAllowance = statutoryPersonalAllowance;
  let marginalTaxRate = 0;

  const allSourcesCoded = sources.every((s) => s.code !== null);

  if (!usingTaxCodes) {
    // Default combined calculation: single PA, employment fills lower bands, military on top.
    const combined = calculateIncomeTax(totalTaxableIncome, taxRegion, statutoryPersonalAllowance, taxYear);
    let paRemaining = statutoryPersonalAllowance;
    const taxableAmounts = sources.map((s) => {
      const absorbed = Math.min(s.amount, paRemaining);
      paRemaining -= absorbed;
      return s.amount - absorbed;
    });
    const perSource = splitBreakdownAcrossSources(combined.breakdown, taxableAmounts);

    sources.forEach((src, i) => {
      const total = perSource[i].reduce((sum, b) => sum + b.tax, 0);
      if (src.label === 'employment') {
        employmentIncomeTax = total;
        employmentTaxBreakdown = perSource[i];
      } else {
        militaryPensionTax = total;
        militaryTaxBreakdown = perSource[i];
      }
    });

    marginalTaxRate = getMarginalTaxRate(totalTaxableIncome, taxRegion, taxYear);
  } else if (allSourcesCoded) {
    // Every active source has an explicit valid tax code.
    effectivePersonalAllowance = sources.reduce(
      (sum, s) => sum + (s.code ? s.code.personalAllowance : 0),
      0,
    );

    for (const src of sources) {
      const res = calculateTaxWithCode(src.amount, src.code!, taxRegion, taxYear);
      if (src.label === 'employment') {
        employmentIncomeTax = res.total;
        employmentTaxBreakdown = res.breakdown;
      } else {
        militaryPensionTax = res.total;
        militaryTaxBreakdown = res.breakdown;
      }
    }

    const primaryCodedSource =
      sources.find((s) => s.label === 'employment' && (s.amount > 0 || sources.length === 1)) ??
      sources[sources.length - 1];
    marginalTaxRate = getMarginalRateWithCode(
      primaryCodedSource.amount,
      primaryCodedSource.code!,
      taxRegion,
      taxYear,
    );
  } else {
    // Mixed mode: one source has an explicit code and the other is codeless.
    // The coded source runs with its code; the codeless source receives only the
    // statutory PA not already absorbed by the coded source and stacks above any
    // progressive band capacity already consumed by the coded source.
    const codedSource = sources.find((s) => s.code !== null)!;
    const codelessSource = sources.find((s) => s.code === null)!;
    const code = codedSource.code!;

    const codedResult = calculateTaxWithCode(codedSource.amount, code, taxRegion, taxYear);

    const paAbsorbedByCoded = Math.min(codedSource.amount, code.personalAllowance);
    const remainingPA = Math.max(0, statutoryPersonalAllowance - paAbsorbedByCoded);

    let progressiveBandsOccupied = 0;
    let codelessRegion = taxRegion;
    if (!isFlatRateCode(code)) {
      codelessRegion = getEffectiveRegion(code, taxRegion);
      progressiveBandsOccupied =
        code.type === 'K'
          ? codedSource.amount + code.kAdjustment
          : Math.max(0, codedSource.amount - code.personalAllowance);
    }

    const codelessTaxable = Math.max(0, codelessSource.amount - remainingPA);
    const codelessResult = calculateTaxableSlice(
      progressiveBandsOccupied,
      codelessTaxable,
      codelessRegion,
      taxYear,
    );

    if (codedSource.label === 'employment') {
      employmentIncomeTax = codedResult.total;
      employmentTaxBreakdown = codedResult.breakdown;
      militaryPensionTax = codelessResult.total;
      militaryTaxBreakdown = codelessResult.breakdown;
    } else {
      militaryPensionTax = codedResult.total;
      militaryTaxBreakdown = codedResult.breakdown;
      employmentIncomeTax = codelessResult.total;
      employmentTaxBreakdown = codelessResult.breakdown;
    }

    effectivePersonalAllowance = code.personalAllowance + remainingPA;

    // Marginal rate on earning £1 more of employment income:
    if (codedSource.label === 'employment' && isFlatRateCode(code)) {
      marginalTaxRate = getMarginalRateWithCode(codedSource.amount, code, taxRegion, taxYear);
    } else {
      const topProgressiveTaxable = progressiveBandsOccupied + codelessTaxable;
      marginalTaxRate =
        topProgressiveTaxable > 0
          ? getBandRateAtIncome(topProgressiveTaxable, codelessRegion, 0, taxYear)
          : 0;
    }
  }

  const incomeTax = employmentIncomeTax + militaryPensionTax;
  const taxBreakdown: TaxBreakdownBand[] = militaryPension > 0
    ? [
        ...employmentTaxBreakdown.map((b) => ({ ...b, name: `Employment: ${b.name}` })),
        ...militaryTaxBreakdown.map((b) => ({ ...b, name: `Military: ${b.name}` })),
      ]
    : [...employmentTaxBreakdown];

  // NI on NI-liable sources only.
  const niIncome = sources.filter((s) => s.niLiable).reduce((sum, s) => sum + s.amount, 0);
  const { total: nationalInsurance, breakdown: niBreakdown } = calculateNI(niIncome);

  // Exact Income Tax + NI saved by the employee salary-sacrifice pension contribution.
  let pensionTaxSaving = 0;
  if (effectivePension > 0) {
    const withoutPension = calculate({ ...input, pensionContribution: 0 });
    pensionTaxSaving = Math.max(
      0,
      withoutPension.incomeTax + withoutPension.nationalInsurance - (incomeTax + nationalInsurance),
    );
  }

  // Post-tax deductions
  const totalPostTaxDeductions = postTaxDeductions.reduce(
    (sum, d) => sum + d.amount, 0
  );

  const totalDeductions = employmentIncomeTax + nationalInsurance + totalSalarySacrifice;
  const netFromEmployment = clampedSalary - totalDeductions;
  const netFromMilitary = militaryPension - militaryPensionTax;
  const netAnnualIncome = netFromEmployment + netFromMilitary - totalPostTaxDeductions;

  const totalPensionPot = effectivePension + employerPension;

  // Effective tax rate: combined income tax + NI as a fraction of total taxable income
  // (income after salary sacrifice, before post-tax deductions). Measures the tax burden
  // on income actually subject to PAYE.
  const effectiveTaxRate =
    totalTaxableIncome > 0
      ? (incomeTax + nationalInsurance) / totalTaxableIncome
      : 0;

  return {
    grossSalary: clampedSalary,
    totalSalarySacrifice,
    pensionContribution: effectivePension,
    otherSalarySacrifice: effectiveOtherSacrifice,
    taxableEmploymentIncome,
    militaryPension,
    totalTaxableIncome,
    personalAllowance: effectivePersonalAllowance,
    incomeTax,
    nationalInsurance,
    employmentIncomeTax,
    militaryPensionTax,
    totalDeductions,
    netAnnualIncome,

    employerPension,
    totalPensionPot,
    pensionTaxSaving,

    postTaxDeductions,
    totalPostTaxDeductions,

    employmentTaxCodeInfo: sources.find((s) => s.label === 'employment')?.code ?? null,
    militaryTaxCodeInfo: sources.find((s) => s.label === 'military')?.code ?? null,
    usingTaxCodes,

    taxBreakdown,
    niBreakdown,
    employmentTaxBreakdown,
    militaryTaxBreakdown,
    effectiveTaxRate,
    marginalTaxRate,
  };
}

// --- Scenario Comparison ---

export interface OptimisationTarget {
  name: string;
  threshold: number;
}

export interface ScenarioDiff {
  grossSalary: number;
  pensionContribution: number;
  salarySacrifice: number;
  incomeTax: number;
  nationalInsurance: number;
  netAnnualIncome: number;
  effectiveTaxRate: number;
  marginalTaxRate: number;
  totalPensionPot: number;
}

/**
 * Get the tax band thresholds the user could optimise down to
 * by increasing workplace pension contributions (salary sacrifice).
 *
 * Tax bands and the £100k PA taper apply to combined `totalTaxableIncome`
 * (`taxableEmploymentIncome + militaryPension`), while salary sacrifice can only
 * reduce employment income — so a threshold is reachable iff
 * `totalTaxableIncome > threshold` and `threshold >= militaryPension`.
 */
export function getOptimisationTargets(
  input: CalculationInput,
  result: CalculationResult,
): OptimisationTarget[] {
  const totalTaxable = result.totalTaxableIncome;
  const minReachableTaxable = result.militaryPension;
  const bands = getBaseTaxBands(input.taxRegion, input.taxYear ?? '2025-26');

  const candidates: OptimisationTarget[] = [];

  for (const band of bands) {
    // Skip PA (0%), Starter (19%), Basic (20%) — no meaningful tax saving from these thresholds
    if (band.rate < 0.21) continue;
    if (totalTaxable > band.threshold && band.threshold >= minReachableTaxable) {
      const label = `${band.name} (${formatCurrency(band.threshold).replace('.00', '')})`;
      candidates.push({ name: label, threshold: band.threshold });
    }
  }

  // Keep at most the two highest band thresholds (nearest meaningful optimisation targets)
  const targets = candidates.slice(-2);

  // PA taper target (£100,000), if not already present and reachable via salary sacrifice
  if (
    totalTaxable > PA_TAPER_THRESHOLD &&
    PA_TAPER_THRESHOLD >= minReachableTaxable &&
    !targets.some((t) => t.threshold === PA_TAPER_THRESHOLD)
  ) {
    targets.push({
      name: `PA Taper (${formatCurrency(PA_TAPER_THRESHOLD).replace('.00', '')})`,
      threshold: PA_TAPER_THRESHOLD,
    });
  }

  targets.sort((a, b) => a.threshold - b.threshold);
  return targets;
}

/**
 * Calculate the exact annual pension contribution (salary sacrifice)
 * needed to bring combined taxable income (`taxableEmploymentIncome + militaryPension`)
 * down to the target threshold.
 *
 * Returns the TOTAL pension contribution needed (not additional on top of existing).
 * Returns null if already at/below the threshold or if reaching the threshold would
 * require sacrificing more than available employment salary (e.g. military pension alone
 * exceeds the target threshold).
 */
export function calculateOptimalPension(
  input: CalculationInput,
  targetThreshold: number,
): number | null {
  const { annualSalary, salarySacrifice, pensionContribution, militaryPension } = input;
  const maxPension = annualSalary - salarySacrifice;
  if (maxPension <= 0) return null;

  const currentEmploymentTaxable = Math.max(0, maxPension - pensionContribution);
  const currentTotalTaxable = currentEmploymentTaxable + militaryPension;

  if (currentTotalTaxable <= targetThreshold) return null;

  const pensionNeeded = maxPension + militaryPension - targetThreshold;

  if (pensionNeeded > maxPension || pensionNeeded < 0) return null;

  return pensionNeeded;
}

/**
 * Calculate the difference between two calculation results.
 * Returns b - a for each field (positive = b is higher).
 */
export function diffResults(
  a: CalculationResult,
  b: CalculationResult,
): ScenarioDiff {
  return {
    grossSalary: b.grossSalary - a.grossSalary,
    pensionContribution: b.pensionContribution - a.pensionContribution,
    // Uses otherSalarySacrifice (non-pension sacrifice only) since pensionContribution is diffed separately
    salarySacrifice: b.otherSalarySacrifice - a.otherSalarySacrifice,
    incomeTax: b.incomeTax - a.incomeTax,
    nationalInsurance: b.nationalInsurance - a.nationalInsurance,
    netAnnualIncome: b.netAnnualIncome - a.netAnnualIncome,
    effectiveTaxRate: b.effectiveTaxRate - a.effectiveTaxRate,
    marginalTaxRate: b.marginalTaxRate - a.marginalTaxRate,
    totalPensionPot: b.totalPensionPot - a.totalPensionPot,
  };
}

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function formatPercent(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

/**
 * Scale an annual figure to another pay period. Used by the UI to render monthly
 * (or weekly / fortnightly) breakdowns without storing duplicate fields on the
 * CalculationResult.
 */
export type PayPeriod = 'annual' | 'monthly' | 'fortnightly' | 'weekly';

const PERIOD_DIVISOR: Record<PayPeriod, number> = {
  annual: 1,
  monthly: 12,
  fortnightly: 26,
  weekly: 52,
};

export function scalePeriod(annual: number, period: PayPeriod): number {
  return annual / PERIOD_DIVISOR[period];
}
