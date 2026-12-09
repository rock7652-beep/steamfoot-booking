// Existing native business suites; executed only by disposable.mjs.
export const suites = {
  unit: [
    'wallet-session-service', 'wallet-session-correction', 'plan-session-adjustment',
    'course-points-booking', 'course-teacher-fee', 'course-monthly-settlement', 'course-monthly-query',
    'course-monthly-access', 'staff-settlement-query', 'beauty-charge-finance', 'beauty-customer-finance-read',
    'beauty-allocation', 'beauty-access', 'staff-permissions-store-scope', 'customer-booking-permission',
  ].map(s => `src/__tests__/${s}.test.ts`),
  postgres: ['course-refund', 'plan-session-adjustment', 'steam-session-adjustment', 'finance.pg.integration'].map(s => `src/__tests__/${s.endsWith('.integration') ? s : s + '.pg'}.test.ts`),
};
