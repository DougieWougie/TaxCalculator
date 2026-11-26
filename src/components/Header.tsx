import type { TaxYear } from '../taxEngine';
import { CopyLinkButton } from './CopyLinkButton';

export function Header({
  taxYear = '2026-27',
  onTaxYearChange,
}: {
  taxYear?: TaxYear;
  onTaxYearChange?: (year: TaxYear) => void;
}) {
  return (
    <header className="header">
      <h1>UK Ex-Military Pension & Salary Calculator</h1>
      <p>See exactly what you take home after tax, NI, and pension contributions</p>
      <div className="header-meta">
        {onTaxYearChange ? (
          <div className="tax-year-toggle" role="group" aria-label="Tax year">
            <button
              type="button"
              className={`tax-year-btn ${taxYear === '2025-26' ? 'active' : ''}`}
              onClick={() => onTaxYearChange('2025-26')}
              aria-pressed={taxYear === '2025-26'}
            >
              2025–26
            </button>
            <button
              type="button"
              className={`tax-year-btn ${taxYear === '2026-27' ? 'active' : ''}`}
              onClick={() => onTaxYearChange('2026-27')}
              aria-pressed={taxYear === '2026-27'}
            >
              2026–27
            </button>
          </div>
        ) : (
          <div className="tax-year-badge">Tax Year {taxYear.replace('-', ' – ')}</div>
        )}
        <CopyLinkButton />
      </div>
    </header>
  );
}
