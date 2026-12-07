// Impact selection over existing native tests, never a feature-specific fixture registry.
import { basename } from 'node:path';
import { suites } from './regression.mjs';
const allModules=['steam','sports','music','beauty'];
export function selectScope(paths, availableTests=[]) {
  if(!Array.isArray(paths)||paths.some(p=>typeof p!=='string'||p.startsWith('/')||p.split('/').includes('..')))throw Error('Invalid changed paths');
  const code=paths.filter(p=>/^(src\/|prisma\/|course-prisma\/|beauty-prisma\/|supabase\/|next.config\.|vercel.json|package(-lock)?\.json)/.test(p));
  const ui=code.some(p=>/^src\/components\/|^src\/app\/(?!api\/)|\.css$/.test(p));
  const makeup=code.some(p=>/makeup|wallet-session|plan-usage-(grid|progress)|course-card-progress|wallet-plan-progress|course-phone-plan-grids/.test(p));
  const financial=code.some(p=>/finance|financial|settlement|payment|refund|cashbook|cash-drawer|teacher-fee|wallet|course-booking|checkout|purchase|charge|inventory|transaction|revenue/.test(p));
  const shared=makeup||financial||code.some(p=>/auth|permission|feature|entitlement|date-utils|proxy\.[jt]s|middleware\.[jt]s|^(prisma|course-prisma|beauty-prisma|supabase)\//.test(p));
  const unclassified=code.some(p=>/^src\/(lib|server)\//.test(p)&&!/(steam|sports|music|beauty|course)/.test(p));
  const broad=shared||unclassified||code.some(p=>/^package(-lock)?\.json$|^next.config\.|^vercel\.json$/.test(p))||code.some(p=>/^src\/(app\/api|__tests__\/helpers)\//.test(p))||code.some(p=>/course/.test(p)&&!ui);
  const found=allModules.filter(m=>code.some(p=>p.includes(m)));
  const modules=code.length?(broad||!found.length?allModules:found):[];
  const selected=new Set(availableTests.filter(test=>code.includes(test)||code.some(file=>basename(test).replace(/\.test\.[cm]?[jt]sx?$/,'')===basename(file).replace(/\.[cm]?[jt]sx?$/,''))));
  if(broad)for(const test of [...suites.unit,...suites.postgres])selected.add(test);
  if(makeup)for(const test of availableTests.filter(t=>/makeup|session-adjustment|attendance-correction/.test(t)))selected.add(test);
  const tests=[...selected].sort(),postgres=tests.filter(t=>/\.pg\./.test(t));
  const unit=tests.filter(t=>!postgres.includes(t));
  const release=[];
  if(ui)release.push('ui.native-business-rwd','device.required-browser');
  if(makeup)release.push('business.native-transitions-and-accounting');
  if(financial)release.push('finance.native-operation-and-independent-oracle');
  if(shared)release.push('permissions.native-roles-and-store-isolation');
  if(code.some(p=>/feature|entitlement|settings/.test(p)))release.push('settings.hq-three-states');
  if(code.some(p=>/auth|proxy|runtime-env|^(prisma|course-prisma|beauty-prisma|supabase)\/|^vercel\.|^next.config/.test(p)))release.push('hosted.required-platform-facts');
  return { modules,risk:broad?'cross-module':code.length?'targeted':'framework-or-documentation',ui,makeup,financial,unit,postgres,release,needsDatabase:postgres.length>0,uncoveredBusiness:code.some(p=>/^src\/(lib|server)\//.test(p))&&!tests.length };
}
