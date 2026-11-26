import { describe, it, expect } from 'vitest';
import {
  calculate,
  parseTaxCode,
  getOptimisationTargets,
  calculateOptimalPension,
  diffResults,
  scalePeriod,
  type CalculationInput,
} from './taxEngine';

// Helper: run a minimal calculation and return annual income tax
function calcTax(annualSalary: number, region: 'scottish' | 'english' = 'scottish'): number {
  return calculate({
    annualSalary,
    salarySacrifice: 0,
    pensionContribution: 0,
    employerPension: 0,
    militaryPension: 0,
    postTaxDeductions: [],
    taxRegion: region,
    employmentTaxCode: '',
    militaryPensionTaxCode: '',
  }).incomeTax;
}

describe('Scottish tax bands 2025-26', () => {
  it('taxes zero on income at or below personal allowance', () => {
    expect(calcTax(12_570)).toBe(0);
  });

  it('taxes £1 of starter rate income at 19p', () => {
    // Income of £12,571 — exactly £1 into the Starter Rate band
    expect(calcTax(12_571)).toBeCloseTo(0.19, 5);
  });

  it('correctly taxes full Starter Rate band (£2,827 @ 19%)', () => {
    // Income of £15,397 — top of Starter Rate
    // Starter band: £12,571–£15,397 = 2,827 pounds @ 19% = £537.13
    expect(calcTax(15_397)).toBeCloseTo(537.13, 1);
  });

  it('correctly taxes £1 into Basic Rate band at 20p', () => {
    // £15,398 income — £1 into Basic Rate
    // Starter: 2827 @ 19% = 537.13, Basic: 1 @ 20% = 0.20
    expect(calcTax(15_398)).toBeCloseTo(537.13 + 0.20, 1);
  });

  it('correctly taxes sample income of £86,800 (salary £82k + pension offset + military)', () => {
    // Scottish tax on £86,800:
    // PA:           £12,570 @ 0%  =    £0.00
    // Starter:       £2,827 @ 19% =  £537.13
    // Basic:        £12,094 @ 20% = £2,418.80
    // Intermediate: £16,171 @ 21% = £3,395.91
    // Higher:       £31,338 @ 42% = £13,161.96
    // Advanced:     £11,800 @ 45% =  £5,310.00
    // Total = £24,823.80
    expect(calcTax(86_800)).toBeCloseTo(24_823.80, 0);
  });
});

describe('English tax bands 2025-26', () => {
  it('taxes zero on income at or below personal allowance', () => {
    expect(calcTax(12_570, 'english')).toBe(0);
  });

  it('taxes £1 of basic rate income at 20p', () => {
    expect(calcTax(12_571, 'english')).toBeCloseTo(0.20, 5);
  });

  it('correctly taxes full Basic Rate band (£37,700 @ 20%)', () => {
    // £50,270 — top of Basic Rate
    // Basic: £37,700 @ 20% = £7,540
    expect(calcTax(50_270, 'english')).toBeCloseTo(7_540, 0);
  });
});

// Helper: build a standard CalculationInput
function makeInput(overrides: Partial<CalculationInput> = {}): CalculationInput {
  return {
    annualSalary: 45_000,
    salarySacrifice: 0,
    pensionContribution: 0,
    employerPension: 0,
    militaryPension: 0,
    postTaxDeductions: [],
    taxRegion: 'scottish',
    employmentTaxCode: '',
    militaryPensionTaxCode: '',
    ...overrides,
  };
}

describe('getOptimisationTargets', () => {
  it('returns relevant thresholds above which the user currently sits (Scottish)', () => {
    const input = makeInput({ annualSalary: 86_800 });
    const result = calculate(input);
    const targets = getOptimisationTargets(input, result);
    expect(targets).toEqual([
      { name: 'Higher Rate (£43,662)', threshold: 43_662 },
      { name: 'Advanced Rate (£75,000)', threshold: 75_000 },
    ]);
  });

  it('returns PA taper target when income is above £100k (Scottish)', () => {
    const input = makeInput({ annualSalary: 130_000 });
    const result = calculate(input);
    const targets = getOptimisationTargets(input, result);
    expect(targets).toContainEqual({ name: 'PA Taper (£100,000)', threshold: 100_000 });
  });

  it('returns relevant thresholds for English taxpayer', () => {
    const input = makeInput({ annualSalary: 60_000, taxRegion: 'english' });
    const result = calculate(input);
    const targets = getOptimisationTargets(input, result);
    expect(targets).toEqual([
      { name: 'Higher Rate (£50,270)', threshold: 50_270 },
    ]);
  });

  it('returns empty array when income is in Personal Allowance band', () => {
    const input = makeInput({ annualSalary: 12_000 });
    const result = calculate(input);
    const targets = getOptimisationTargets(input, result);
    expect(targets).toEqual([]);
  });

  it('accounts for existing salary sacrifice when determining taxable income', () => {
    const input = makeInput({ annualSalary: 50_000, salarySacrifice: 8_000 });
    const result = calculate(input);
    const targets = getOptimisationTargets(input, result);
    expect(targets).toEqual([
      { name: 'Intermediate Rate (£27,491)', threshold: 27_491 },
    ]);
  });
});

describe('calculateOptimalPension', () => {
  it('calculates pension needed to drop below Scottish Advanced Rate threshold', () => {
    const input = makeInput({ annualSalary: 86_800 });
    expect(calculateOptimalPension(input, 75_000)).toBe(11_800);
  });

  it('accounts for existing pension contribution', () => {
    const input = makeInput({ annualSalary: 86_800, pensionContribution: 5_000 });
    expect(calculateOptimalPension(input, 75_000)).toBe(11_800);
  });

  it('accounts for existing salary sacrifice', () => {
    const input = makeInput({ annualSalary: 86_800, salarySacrifice: 3_000 });
    expect(calculateOptimalPension(input, 75_000)).toBe(8_800);
  });

  it('returns null when already below the threshold', () => {
    const input = makeInput({ annualSalary: 40_000 });
    expect(calculateOptimalPension(input, 75_000)).toBeNull();
  });

  it('calculates pension when available salary is constrained', () => {
    const input = makeInput({ annualSalary: 20_000, salarySacrifice: 19_000 });
    expect(calculateOptimalPension(input, 0)).toBe(1_000);
  });

  it('returns null when already below threshold due to full sacrifice', () => {
    const input = makeInput({ annualSalary: 50_000, salarySacrifice: 50_000 });
    expect(calculateOptimalPension(input, 43_662)).toBeNull();
  });

  it('handles PA taper threshold correctly', () => {
    const input = makeInput({ annualSalary: 130_000 });
    expect(calculateOptimalPension(input, 100_000)).toBe(30_000);
  });
});

describe('effectiveTaxRate', () => {
  it('computes rate against taxable income, not gross', () => {
    // £60k salary, £10k pension sacrifice → £50k taxable
    // English taxpayer: tax = (50000 - 12570) * 0.20 = 7486
    //                   NI  = (50270 - 12570) * 0.08 + (50000 - 50270) * 0.02 = 3016 - (0 since 50000 < 50270)
    //                       = (50000 - 12570) * 0.08 = 2994.40
    // Effective rate = (7486 + 2994.40) / 50000 = 0.2096 (~20.96%)
    const result = calculate({
      annualSalary: 60_000,
      salarySacrifice: 0,
      pensionContribution: 10_000,
      employerPension: 0,
      militaryPension: 0,
      postTaxDeductions: [],
      taxRegion: 'english',
      employmentTaxCode: '',
      militaryPensionTaxCode: '',
    });
    expect(result.effectiveTaxRate).toBeCloseTo(0.2096, 3);
  });

  it('is zero when taxable income is zero', () => {
    const result = calculate({
      annualSalary: 10_000,
      salarySacrifice: 0,
      pensionContribution: 0,
      employerPension: 0,
      militaryPension: 0,
      postTaxDeductions: [],
      taxRegion: 'english',
      employmentTaxCode: '',
      militaryPensionTaxCode: '',
    });
    expect(result.effectiveTaxRate).toBe(0);
  });
});

describe('military pension band-level breakdown (no tax codes)', () => {
  it('employment fills lower bands, military fills the remainder', () => {
    // Scottish taxpayer: £40k employment + £10k military = £50k total
    // PA: 12570 (no taper)
    // Bands:
    //   Starter:      12570..15397 = 2827  @ 19%  (all employment)
    //   Basic:        15397..27491 = 12094 @ 20%  (all employment)
    //   Intermediate: 27491..43662 = 16171 @ 21%
    //     employment fills 27491..40000 = 12509
    //     military    fills 40000..43662 = 3662
    //   Higher:       43662..50000 = 6338  @ 42%  (all military)
    const result = calculate({
      annualSalary: 40_000,
      salarySacrifice: 0,
      pensionContribution: 0,
      employerPension: 0,
      militaryPension: 10_000,
      postTaxDeductions: [],
      taxRegion: 'scottish',
      employmentTaxCode: '',
      militaryPensionTaxCode: '',
    });

    expect(result.employmentTaxBreakdown.map((b) => b.name)).toEqual([
      'Starter Rate', 'Basic Rate', 'Intermediate Rate',
    ]);

    expect(result.militaryTaxBreakdown.map((b) => b.name)).toEqual([
      'Intermediate Rate', 'Higher Rate',
    ]);

    const milInter = result.militaryTaxBreakdown.find((b) => b.name === 'Intermediate Rate')!;
    const milHigher = result.militaryTaxBreakdown.find((b) => b.name === 'Higher Rate')!;
    expect(milInter.taxableInBand).toBeCloseTo(3_662, 0);
    expect(milHigher.taxableInBand).toBeCloseTo(6_338, 0);

    expect(result.militaryPensionTax).toBeCloseTo(
      milInter.taxableInBand * 0.21 + milHigher.taxableInBand * 0.42,
      1,
    );
  });

  it('military breakdown is empty when no military pension', () => {
    const result = calculate({
      annualSalary: 40_000,
      salarySacrifice: 0,
      pensionContribution: 0,
      employerPension: 0,
      militaryPension: 0,
      postTaxDeductions: [],
      taxRegion: 'scottish',
      employmentTaxCode: '',
      militaryPensionTaxCode: '',
    });
    expect(result.militaryTaxBreakdown).toEqual([]);
    expect(result.militaryPensionTax).toBe(0);
  });
});

describe('military pension with employment tax code but no military code', () => {
  // Scottish: £40k employment (code S1257L) + £12k military pension, no military code.
  // The pension must be taxed at marginal rates stacked above employment income —
  // NOT given its own personal allowance.
  //   Employment: Starter 2,827 @ 19% + Basic 12,094 @ 20% + Intermediate 12,509 @ 21% = £5,582.82
  //   Military:   Intermediate 3,662 @ 21% (£769.02) + Higher 8,338 @ 42% (£3,501.96) = £4,270.98
  const input = makeInput({
    annualSalary: 40_000,
    militaryPension: 12_000,
    employmentTaxCode: 'S1257L',
  });

  it('taxes the military pension above employment income, with no second PA', () => {
    const result = calculate(input);
    expect(result.militaryPensionTax).toBeCloseTo(4_270.98, 1);
    expect(result.incomeTax).toBeCloseTo(9_853.80, 1);
  });

  it('produces the same total tax as the same incomes with no codes at all', () => {
    const withCode = calculate(input);
    const noCodes = calculate({ ...input, employmentTaxCode: '' });
    expect(withCode.incomeTax).toBeCloseTo(noCodes.incomeTax, 2);
  });

  it('reports the military slice against real band names', () => {
    const result = calculate(input);
    expect(result.militaryTaxBreakdown.map((b) => b.name)).toEqual([
      'Intermediate Rate', 'Higher Rate',
    ]);
  });

  it('still applies a flat-rate military code when one is supplied', () => {
    const result = calculate(makeInput({
      annualSalary: 40_000,
      militaryPension: 12_000,
      militaryPensionTaxCode: 'SBR',
    }));
    expect(result.militaryPensionTax).toBeCloseTo(2_400, 1);
    expect(result.employmentIncomeTax).toBeCloseTo(5_582.82, 1);
  });
});

describe('personal allowance taper narrows the higher-rate threshold', () => {
  // Band widths are fixed in taxable income, so when the PA tapers the gross
  // threshold of every band below £125,140 falls with it.
  it('English £110k: PA £7,570, basic band still £37,700 wide', () => {
    // Basic: 37,700 @ 20% = 7,540; Higher: 110,000 - 45,270 = 64,730 @ 40% = 25,892
    expect(calcTax(110_000, 'english')).toBeCloseTo(33_432, 0);
  });

  it('English £130k: PA fully tapered, basic band is £0–£37,700', () => {
    // Basic: 37,700 @ 20% = 7,540; Higher: 87,440 @ 40% = 34,976; Additional: 4,860 @ 45% = 2,187
    expect(calcTax(130_000, 'english')).toBeCloseTo(44_703, 0);
  });

  it('Scottish £130k: PA fully tapered, all bands shift down by £12,570', () => {
    // Starter 2,827 @ 19% + Basic 12,094 @ 20% + Intermediate 16,171 @ 21%
    // + Higher 31,338 @ 42% + Advanced 62,710 @ 45% + Top 4,860 @ 48% = £50,066.10
    expect(calcTax(130_000)).toBeCloseTo(50_066.10, 0);
  });

  it('0T code applies bands from zero with correct widths', () => {
    // English £60k on 0T: Basic 37,700 @ 20% = 7,540; Higher 22,300 @ 40% = 8,920
    const result = calculate(makeInput({
      annualSalary: 60_000,
      taxRegion: 'english',
      employmentTaxCode: '0T',
    }));
    expect(result.employmentIncomeTax).toBeCloseTo(16_460, 0);
  });
});

describe('scalePeriod', () => {
  it('returns the input for annual', () => {
    expect(scalePeriod(12_000, 'annual')).toBe(12_000);
  });
  it('divides by 12 for monthly', () => {
    expect(scalePeriod(12_000, 'monthly')).toBe(1_000);
  });
  it('divides by 26 for fortnightly', () => {
    expect(scalePeriod(26_000, 'fortnightly')).toBe(1_000);
  });
  it('divides by 52 for weekly', () => {
    expect(scalePeriod(52_000, 'weekly')).toBe(1_000);
  });
});

describe('diffResults', () => {
  it('calculates correct deltas between two results', () => {
    const inputA = makeInput({ annualSalary: 55_000 });
    const inputB = makeInput({ annualSalary: 60_000 });
    const resultA = calculate(inputA);
    const resultB = calculate(inputB);
    const diff = diffResults(resultA, resultB);

    expect(diff.grossSalary).toBe(resultB.grossSalary - resultA.grossSalary);
    expect(diff.grossSalary).toBe(5_000);
    expect(diff.incomeTax).toBe(resultB.incomeTax - resultA.incomeTax);
    expect(diff.nationalInsurance).toBe(resultB.nationalInsurance - resultA.nationalInsurance);
    expect(diff.netAnnualIncome).toBe(resultB.netAnnualIncome - resultA.netAnnualIncome);
  });

  it('returns zero deltas for identical results', () => {
    const input = makeInput({ annualSalary: 55_000 });
    const result = calculate(input);
    const diff = diffResults(result, result);

    expect(diff.grossSalary).toBe(0);
    expect(diff.incomeTax).toBe(0);
    expect(diff.nationalInsurance).toBe(0);
    expect(diff.netAnnualIncome).toBe(0);
    expect(diff.effectiveTaxRate).toBe(0);
    expect(diff.totalPensionPot).toBe(0);
  });

  it('shows negative deltas when scenario B has lower take-home', () => {
    const inputA = makeInput({ annualSalary: 60_000 });
    const inputB = makeInput({ annualSalary: 50_000 });
    const resultA = calculate(inputA);
    const resultB = calculate(inputB);
    const diff = diffResults(resultA, resultB);

    expect(diff.grossSalary).toBeLessThan(0);
    expect(diff.netAnnualIncome).toBeLessThan(0);
  });

  it('handles pension optimisation scenario', () => {
    const inputA = makeInput({ annualSalary: 86_800 });
    const inputB = makeInput({ annualSalary: 86_800, pensionContribution: 11_800 });
    const resultA = calculate(inputA);
    const resultB = calculate(inputB);
    const diff = diffResults(resultA, resultB);

    expect(diff.pensionContribution).toBe(11_800);
    expect(diff.totalPensionPot).toBe(11_800);
    expect(diff.netAnnualIncome).toBeLessThan(0);
    expect(diff.incomeTax).toBeLessThan(0);
  });
});

describe('Scottish tax bands 2026-27', () => {
  it('correctly taxes full 2026-27 Starter Rate band (£3,967 @ 19%)', () => {
    const res = calculate(makeInput({ annualSalary: 16_537, taxYear: '2026-27' }));
    expect(res.incomeTax).toBeCloseTo(3_967 * 0.19, 2);
  });

  it('correctly taxes full 2026-27 Starter + Basic bands up to £29,526', () => {
    const res = calculate(makeInput({ annualSalary: 29_526, taxYear: '2026-27' }));
    // Starter: 3,967 @ 19% = 753.73; Basic: 12,989 @ 20% = 2,597.80 -> 3,351.53
    expect(res.incomeTax).toBeCloseTo(3_351.53, 2);
  });

  it('reduces tax on £50,000 compared with 2025-26 due to wider Starter and Basic bands', () => {
    const tax2526 = calculate(makeInput({ annualSalary: 50_000, taxYear: '2025-26' })).incomeTax;
    const tax2627 = calculate(makeInput({ annualSalary: 50_000, taxYear: '2026-27' })).incomeTax;
    // 1,140 moved from 20%/21% down to 19% + 1,995 moved from 21% to 20%:
    // Exact difference: (3967 - 2827)*(0.21 - 0.19) + (12989 - 12094)*(0.21 - 0.20) = 22.80 + 8.95 = £31.75
    expect(tax2526 - tax2627).toBeCloseTo(31.75, 2);
  });
});

describe('parseTaxCode and regional/flat-rate codes', () => {
  it('parses non-cumulative W1, M1, and X suffixes', () => {
    expect(parseTaxCode('1257L W1')).toMatchObject({
      isValid: true,
      type: 'cumulative',
      personalAllowance: 12_570,
      isNonCumulative: true,
    });
    expect(parseTaxCode('S1257LM1')).toMatchObject({
      isValid: true,
      type: 'cumulative',
      personalAllowance: 12_570,
      isScottish: true,
      isNonCumulative: true,
    });
    expect(parseTaxCode('1257L W1/M1')).toMatchObject({
      isValid: true,
      isNonCumulative: true,
    });
    expect(parseTaxCode('0TX')).toMatchObject({
      isValid: true,
      type: '0T',
      isNonCumulative: true,
    });
    expect(parseTaxCode('K475 M1')).toMatchObject({
      isValid: true,
      type: 'K',
      kAdjustment: 4_750,
      isNonCumulative: true,
    });
    expect(parseTaxCode('W1').isValid).toBe(false);
    expect(parseTaxCode('X').isValid).toBe(false);
  });

  it('applies English/Welsh bands for C-prefixed Welsh codes even when Scotland is selected', () => {
    const welshInScotUI = calculate(makeInput({
      annualSalary: 50_000,
      taxRegion: 'scottish',
      employmentTaxCode: 'C1257L',
    }));
    const english = calculate(makeInput({
      annualSalary: 50_000,
      taxRegion: 'english',
      employmentTaxCode: '1257L',
    }));
    expect(welshInScotUI.incomeTax).toBeCloseTo(english.incomeTax, 2);
    expect(welshInScotUI.incomeTax).toBeCloseTo(7_486, 2);

    const welshD0 = calculate(makeInput({
      annualSalary: 30_000,
      taxRegion: 'scottish',
      employmentTaxCode: 'CD0',
    }));
    expect(welshD0.incomeTax).toBeCloseTo(12_000, 2); // 40%, not Scottish 21%
  });

  it('treats D2/D3 as Scottish 45%/48% rates (never 0% in English mode) and rejects CD2/CD3', () => {
    expect(parseTaxCode('CD2').isValid).toBe(false);
    expect(parseTaxCode('CD3').isValid).toBe(false);

    const d2InEnglish = calculate(makeInput({
      annualSalary: 50_000,
      taxRegion: 'english',
      employmentTaxCode: 'D2',
    }));
    expect(d2InEnglish.incomeTax).toBeCloseTo(22_500, 2); // 45%

    const sd3InEnglish = calculate(makeInput({
      annualSalary: 50_000,
      taxRegion: 'english',
      employmentTaxCode: 'SD3',
    }));
    expect(sd3InEnglish.incomeTax).toBeCloseTo(24_000, 2); // 48%
  });
});

describe('custom cumulative PA codes at high incomes (buildTaxBands)', () => {
  it('keeps full £87,440 Higher Rate width on PAYE code 1257L at £130,000', () => {
    // Taxable = 130,000 - 12,570 = 117,430 (<= 125,140 Higher Rate Limit)
    // Basic: 37,700 @ 20% = 7,540; Higher: 79,730 @ 40% = 31,892 -> £39,432
    const res = calculate(makeInput({
      annualSalary: 130_000,
      taxRegion: 'english',
      employmentTaxCode: '1257L',
    }));
    expect(res.employmentTaxBreakdown.map((b) => b.name)).toEqual(['Basic Rate', 'Higher Rate']);
    expect(res.incomeTax).toBeCloseTo(39_432, 2);
  });

  it('does not invert bands or double-tax large allowance codes (9000L at £160k)', () => {
    const res = calculate(makeInput({
      annualSalary: 160_000,
      taxRegion: 'scottish',
      employmentTaxCode: '9000L',
    }));
    const totalTaxedSlice = res.employmentTaxBreakdown.reduce((s, b) => s + b.taxableInBand, 0);
    // £160,000 - £90,000 PA = £70,000 exact taxable income
    expect(totalTaxedSlice).toBeCloseTo(70_000, 2);
  });
});

describe('mixed coded and codeless sources PA allocation', () => {
  it('preserves full PA for codeless military pension when employment uses BR', () => {
    const res = calculate(makeInput({
      annualSalary: 10_000,
      militaryPension: 25_000,
      taxRegion: 'english',
      employmentTaxCode: 'BR',
    }));
    expect(res.employmentIncomeTax).toBeCloseTo(2_000, 2);
    expect(res.militaryPensionTax).toBeCloseTo((25_000 - 12_570) * 0.20, 2);
    expect(res.incomeTax).toBeCloseTo(4_486, 2);
  });

  it('does not grant a second PA when military has 1257L and employment is codeless', () => {
    const res = calculate(makeInput({
      annualSalary: 40_000,
      militaryPension: 20_000,
      taxRegion: 'english',
      militaryPensionTaxCode: '1257L',
    }));
    const combined = calculate(makeInput({
      annualSalary: 40_000,
      militaryPension: 20_000,
      taxRegion: 'english',
    }));
    expect(res.incomeTax).toBeCloseTo(combined.incomeTax, 2);
    expect(res.incomeTax).toBeCloseTo(11_432, 2);
  });

  it('carries unused PA from a small coded employment (£8k on 1257L) to codeless military pension', () => {
    const res = calculate(makeInput({
      annualSalary: 8_000,
      militaryPension: 20_000,
      taxRegion: 'english',
      employmentTaxCode: '1257L',
    }));
    expect(res.employmentIncomeTax).toBe(0);
    // £4,570 remaining PA applied to £20,000 military -> £15,430 @ 20% = £3,086
    expect(res.militaryPensionTax).toBeCloseTo(3_086, 2);
  });
});

describe('pensionTaxSaving, marginal rates, and over-sacrifice clamping', () => {
  it('computes exact tax + NI saving across band thresholds', () => {
    // £55k -> £45k in England: £4,730 @ 42% (40% tax + 2% NI) + £5,270 @ 28% (20% tax + 8% NI) = £3,462.20
    const res = calculate(makeInput({
      annualSalary: 55_000,
      pensionContribution: 10_000,
      taxRegion: 'english',
    }));
    expect(res.pensionTaxSaving).toBeCloseTo(3_462.20, 2);
  });

  it('computes exact saving when pension brings taxable income below Personal Allowance', () => {
    // £20k -> £12k in England: saves (20,000 - 12,570) * 28% = £2,080.40
    const res = calculate(makeInput({
      annualSalary: 20_000,
      pensionContribution: 8_000,
      taxRegion: 'english',
    }));
    expect(res.pensionTaxSaving).toBeCloseTo(2_080.40, 2);
  });

  it('reports accurate marginal rates at £100k, £110k, £125,140, and with tax codes', () => {
    expect(calculate(makeInput({ annualSalary: 100_000, taxRegion: 'english' })).marginalTaxRate).toBeCloseTo(0.40, 4);
    expect(calculate(makeInput({ annualSalary: 110_000, taxRegion: 'english' })).marginalTaxRate).toBeCloseTo(0.60, 4);
    expect(calculate(makeInput({ annualSalary: 125_140, taxRegion: 'english' })).marginalTaxRate).toBeCloseTo(0.45, 4);

    const zeroT = calculate(makeInput({ annualSalary: 60_000, taxRegion: 'english', employmentTaxCode: '0T' }));
    expect(zeroT.personalAllowance).toBe(0);
    expect(zeroT.marginalTaxRate).toBeCloseTo(0.40, 4);

    const nt = calculate(makeInput({ annualSalary: 60_000, taxRegion: 'english', employmentTaxCode: 'NT' }));
    expect(nt.personalAllowance).toBe(0);
    expect(nt.marginalTaxRate).toBe(0);
  });

  it('clamps salary sacrifice + pension to gross salary without deducting from military pension', () => {
    const res = calculate(makeInput({
      annualSalary: 30_000,
      pensionContribution: 35_000,
      militaryPension: 20_000,
      taxRegion: 'english',
    }));
    expect(res.totalSalarySacrifice).toBe(30_000);
    expect(res.pensionContribution).toBe(30_000);
    // Only £20,000 military pension remains: tax = (20,000 - 12,570) * 20% = £1,486 -> net = £18,514
    expect(res.netAnnualIncome).toBeCloseTo(18_514, 2);
  });
});

describe('optimisation with military pension and £125,140 threshold', () => {
  it('includes £100k PA taper and Higher Rate when combined salary + military exceeds them', () => {
    const input = makeInput({
      annualSalary: 90_000,
      militaryPension: 20_000,
      taxRegion: 'english',
    });
    const result = calculate(input);
    const targets = getOptimisationTargets(input, result);
    expect(targets).toEqual([
      { name: 'Higher Rate (£50,270)', threshold: 50_270 },
      { name: 'PA Taper (£100,000)', threshold: 100_000 },
    ]);
    expect(calculateOptimalPension(input, 100_000)).toBe(10_000);
    expect(calculateOptimalPension(input, 50_270)).toBe(59_730);
  });

  it('excludes thresholds lower than military pension alone', () => {
    const input = makeInput({
      annualSalary: 20_000,
      militaryPension: 55_000,
      taxRegion: 'english',
    });
    const result = calculate(input);
    expect(getOptimisationTargets(input, result)).toEqual([]);
    expect(calculateOptimalPension(input, 50_270)).toBeNull();
  });

  it('includes Additional/Top Rate (£125,140) when income exceeds £125,140', () => {
    const input = makeInput({ annualSalary: 140_000, taxRegion: 'english' });
    const result = calculate(input);
    const targets = getOptimisationTargets(input, result);
    expect(targets).toContainEqual({ name: 'Additional Rate (£125,140)', threshold: 125_140 });
    expect(calculateOptimalPension(input, 125_140)).toBe(14_860);
  });
});
