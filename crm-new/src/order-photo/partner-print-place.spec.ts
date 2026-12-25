import { partnerPrintPlace } from './partner-print-place';

it('спину исполнитель видит выделенной, грудь — обычной строкой', () => {
  expect(partnerPrintPlace('BACK')).toBe('🔴 <b>ПРИНТ НА СПИНЕ</b>');
  expect(partnerPrintPlace('FRONT_BACK')).toContain('ГРУДЬ + СПИНА');
  expect(partnerPrintPlace('FRONT')).toBe('Грудь');
});
