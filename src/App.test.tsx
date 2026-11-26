import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import App from './App';

afterEach(cleanup);

// Mock Recharts ResponsiveContainer to prevent size calculation errors in JSDOM
vi.mock('recharts', async () => {
  const OriginalRecharts = await vi.importActual<any>('recharts');
  return {
    ...OriginalRecharts,
    ResponsiveContainer: ({ children }: any) => (
      <div style={{ width: '800px', height: '250px' }}>{children}</div>
    ),
  };
});

describe('App Tabs', () => {
  it('renders Overview tab by default and switches tabs correctly', () => {
    render(<App />);

    const isVisible = (el: HTMLElement) => {
      let current: HTMLElement | null = el;
      while(current) {
        if(current.style && current.style.display === 'none') return false;
        current = current.parentElement;
      }
      return true;
    };
    
    // Overview tab content should be visible (e.g. Effective Rates)
    expect(isVisible(screen.getByText('Effective Tax Rate'))).toBe(true);
    
    // Tax Details tab content should NOT be visible
    expect(isVisible(screen.getByText('Income Tax Breakdown'))).toBe(false);

    // Click on Tax Details tab
    const taxTab = screen.getByRole('button', { name: 'Tax Details' });
    fireEvent.click(taxTab);
    
    // Now Tax Breakdown should be visible
    expect(isVisible(screen.getByText('Income Tax Breakdown'))).toBe(true);
    
    // And Overview content should be hidden
    expect(isVisible(screen.getByText('Effective Tax Rate'))).toBe(false);

    // Provide a pension contribution so PensionSummaryCard renders its projection
    const pensionInput = screen.getByLabelText('Pension Contribution (salary sacrifice)');
    fireEvent.change(pensionInput, { target: { value: '5000' } });

    // Click on Pension tab
    const pensionTab = screen.getByRole('button', { name: 'Pension' });
    fireEvent.click(pensionTab);

    // Pension projection should be visible
    expect(isVisible(screen.getByText('Pension Projection'))).toBe(true);
    // Tax Breakdown should be hidden
    expect(isVisible(screen.getByText('Income Tax Breakdown'))).toBe(false);

    // Click on Scenarios tab
    const scenariosTab = screen.getByRole('button', { name: 'Scenarios' });
    fireEvent.click(scenariosTab);

    // Baseline Actions should be visible
    expect(isVisible(screen.getByText('Save as Baseline'))).toBe(true);
    // Pension should be hidden
    expect(isVisible(screen.getByText('Pension Projection'))).toBe(false);
  });

  it('splits net salary and net military bars so bar percentages sum to 100%', () => {
    const { container } = render(<App />);
    const milCheckbox = screen.getByRole('checkbox');
    fireEvent.click(milCheckbox);

    const milInput = screen.getByLabelText('Annual Military Pension');
    fireEvent.change(milInput, { target: { value: '15000' } });

    const pctNodes = container.querySelectorAll('.bar-chart .bar-percent');
    const sum = Array.from(pctNodes).reduce(
      (acc, node) => acc + parseFloat(node.textContent || '0'),
      0,
    );
    expect(sum).toBeCloseTo(100, 0);
  });

  it('shows sub-0.5% effective rate deltas in Scenario Comparison instead of suppressing them', () => {
    render(<App />);
    const scenariosTab = screen.getByRole('button', { name: 'Scenarios' });
    fireEvent.click(scenariosTab);

    fireEvent.click(screen.getByRole('button', { name: 'Save as Baseline' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Sacrifice' }));

    const sacInput = screen.getByPlaceholderText('e.g. 2400 (annual)');
    fireEvent.change(sacInput, { target: { value: '1200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    const effRow = screen.getByText('Effective Rate').closest('tr')!;
    const cells = effRow.querySelectorAll('td');
    // Delta column (4th cell) should show a formatted % delta, not em-dash '—'
    expect(cells[3].textContent).toMatch(/%$/);
  });
});
