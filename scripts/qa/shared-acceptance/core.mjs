import { createHash } from 'node:crypto';

export const modules = ['steam', 'sports', 'music', 'beauty'];
export const viewports = { desktop: { width: 1366, height: 900 }, ipadLandscape: { width: 1024, height: 768 }, ipadPortrait: { width: 768, height: 1024 }, mobile: { width: 390, height: 844 }, narrowMobile: { width: 360, height: 800 } };
export class Blocked extends Error {}
export const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function requireThat(ok, message) { if (!ok) throw new Blocked(message); }
export function localPath(path, origin) {
  requireThat(typeof path === 'string' && path.startsWith('/') && !path.startsWith('//') && !/[\\\s#]/.test(path), 'Invalid same-origin path');
  const u = new URL(path, origin);
  requireThat(u.origin === origin && !u.username && !u.password && ![...u.searchParams.keys()].some(k => /token|secret|password|key/i.test(k)), 'Unsafe path');
  return u.href;
}

// The CI gate covers selected executable checks. Release evidence remains required
// for overall acceptance and can never be promoted by a green automation check.
export function summarize(results) {
  const acceptable = r => r.status === 'PASS' || (r.status === 'SKIPPED' && r.required === false && Boolean(r.reason));
  const counts = Object.fromEntries(['PASS','FAIL','BLOCKED','SKIPPED'].map(s => [s,results.filter(r=>r.status===s).length]));
  const known=results.every(r=>['ci','release'].includes(r.gate)),ci=results.filter(r=>r.gate==='ci');
  return {counts,complete:results.length>0&&known&&results.every(acceptable),automationComplete:ci.length>0&&known&&ci.every(acceptable)};
}
export function publicFailure(error) {
  return { status: 'BLOCKED', reason: error instanceof Blocked ? 'NATIVE_PREREQUISITE_UNAVAILABLE' : 'ISOLATED_EXECUTION_UNAVAILABLE' };
}
// Raw runner output never escapes. Required pending/todo and missing assertions fail closed.
export function suiteResults(files, data, code, interrupted = false) {
  const results=[];
  for(const file of files){
    const suite=data?.testResults?.find(s=>s.name.endsWith('/'+file));
    const assertions=suite?.assertionResults;
    if(interrupted || !assertions?.length){results.push({id:file,status:'BLOCKED',required:true,gate:'ci',reason:interrupted?'EXECUTION_INTERRUPTED':'NATIVE_TEST_DID_NOT_EXECUTE'});continue;}
    assertions.forEach((a,i)=>results.push({id:file+':'+(i+1),status:a.status==='passed'?'PASS':a.status==='failed'?'FAIL':'BLOCKED',required:true,gate:'ci',...(a.status!=='passed'?{reason:a.status==='failed'?'NATIVE_ASSERTION_FAILED':'REQUIRED_ASSERTION_NOT_EXECUTED'}:{})}));
  }
  if(code && !interrupted && results.every(r=>r.status==='PASS'))results.push({id:'suite.exit',status:'FAIL',required:true,gate:'ci',reason:'NATIVE_SUITE_EXIT_FAILED'});
  return results;
}
