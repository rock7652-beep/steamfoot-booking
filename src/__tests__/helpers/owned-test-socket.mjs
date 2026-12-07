import {lstatSync,realpathSync} from 'node:fs';
import {dirname} from 'node:path';
/** Only the current user's 0700 disposable runtime may opt into a Unix socket. */
/** @param {string} value @param {string|undefined} expected */
export function isOwnedTestSocket(value, expected) {
  if(value!==expected||!new RegExp(`^/tmp/steamfoot-qa-${process.getuid?.()}/run-[A-Za-z0-9]+/socket$`).test(value))return false;
  try {
    return [value,dirname(value),dirname(dirname(value))].every(path=>{
      const stat=lstatSync(path);
      return stat.isDirectory()&&!stat.isSymbolicLink()&&stat.uid===process.getuid?.()&&(stat.mode&0o777)===0o700&&realpathSync(path)===path;
    });
  }catch{return false;}
}
