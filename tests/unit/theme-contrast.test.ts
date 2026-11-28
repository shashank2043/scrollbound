import { describe, it } from 'node:test';
import assert from 'node:assert';
import { PRESET_THEMES, calculateContrastRatio } from '../../src/lib/theme';

describe('Theme Contrast & AMOLED Power Optimization', () => {
  it('Dark preset background is pure black (#000000) for AMOLED power savings and passes WCAG AAA', () => {
    assert.strictEqual(
      PRESET_THEMES.dark.bg,
      '#000000',
      'Preset dark theme background must be pure black #000000'
    );
    const contrastRatio = calculateContrastRatio(
      PRESET_THEMES.dark.text,
      PRESET_THEMES.dark.bg
    );
    assert.ok(
      contrastRatio >= 7.0,
      `Contrast ratio (${contrastRatio.toFixed(2)}) must satisfy WCAG AAA (>= 7.0)`
    );
  });

  it('All preset themes provide legible contrast ratios (>= 4.5:1 WCAG AA)', () => {
    for (const [key, theme] of Object.entries(PRESET_THEMES)) {
      const ratio = calculateContrastRatio(theme.text, theme.bg);
      assert.ok(
        ratio >= 4.5,
        `Theme ${key} (${theme.name}) contrast ratio (${ratio.toFixed(2)}) must satisfy WCAG AA (>= 4.5)`
      );
    }
  });
});
