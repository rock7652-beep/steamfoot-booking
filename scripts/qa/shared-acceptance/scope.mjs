// Small impact map over existing native suites, not a second business rule engine.
import { suites } from './regression.mjs';
export function selectScope(paths) {
  if (!Array.isArray(paths) || paths.some(p => typeof p !== 'string' || p.includes('..'))) throw Error('Invalid changed paths');
  const code = paths.filter(p => !/^(docs\/|.*\.md$|artifacts\/)/.test(p));
  if (!code.length) return { modules: [], risk: 'documentation', ui: false, makeup: false, unit: [], postgres: [], reasons: ['DOCUMENTATION_ONLY'] };
  const makeup = code.some(p => /makeup|plan.*(grid|progress)|wallet-plan-progress|course-card-progress|course-phone-plan-grids/.test(p));
  const ui = code.some(p => /src\/(app|components)\/|\.css$/.test(p));
  const shared = makeup || code.some(p => /auth|permission|feature|entitlement|date|finance|settlement|payment|wallet|scripts\/|\.github\/|prisma|package/.test(p));
  const found = ['steam', 'sports', 'music', 'beauty'].filter(m => code.some(p => p.includes(m)));
  const unknown = code.some(p => !/steam|sports|music|beauty/.test(p));
  const all = shared || unknown || !found.length || code.some(p => /course/.test(p));
  const modules = all ? ['steam', 'sports', 'music', 'beauty'] : found;
  // Existing cross-module regressions are deliberately retained for all business changes.
  const unit = [...suites.unit];
  const postgres = [...suites.postgres];
  if (makeup) {
    unit.push(...['course-student-makeup', 'no-show-makeup-credit', 'sports-attendance-correction-makeup', 'sports-assigned-makeup'].map(n => `src/__tests__/${n}.test.ts`));
    postgres.push('src/__tests__/course-student-makeup.pg.test.ts');
  }
  return { modules, risk: all ? 'cross-module' : 'module', ui, makeup, featureStates: code.some(p => /feature|entitlement|settings/.test(p)), hosted: ui || code.some(p => /src\/.*(auth|middleware|database|runtime-env)|^(prisma|course-prisma|beauty-prisma|supabase)\/|^vercel\.|^next.config/.test(p)), unit, postgres, reasons: [all ? 'SHARED_OR_UNCERTAIN_DEPENDENCY' : 'MODULE_CHANGE'] };
}
export const targetMakeupTests = ['plan-grid-makeup-progress', 'lesson-progress-void-date', 'course-card-progress', 'course-card-progress-batch', 'course-phone-plan-grids'].map(n => `src/__tests__/${n}.test.ts`);
