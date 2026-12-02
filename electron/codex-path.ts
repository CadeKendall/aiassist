import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/** Where the Codex CLI's native program is: CODEX_EXECUTABLE, PATH, or the npm global package. */
export function locateCodex():string {
 if(process.env.CODEX_EXECUTABLE) { if(!existsSync(process.env.CODEX_EXECUTABLE)) throw new Error('CODEX_EXECUTABLE does not exist.'); return process.env.CODEX_EXECUTABLE; }
 const windows=process.platform==='win32';
 const triple=windows?`${process.arch==='arm64'?'aarch64':'x86_64'}-pc-windows-msvc`:process.platform==='darwin'?`${process.arch==='arm64'?'aarch64':'x86_64'}-apple-darwin`:`${process.arch==='arm64'?'aarch64':'x86_64'}-unknown-linux-musl`;
 const name=windows?'codex.exe':'codex';
 for(const directory of (process.env.PATH??'').split(path.delimiter)) { const p=path.join(directory,name); if(existsSync(p)) return p; }
 const npmRoot=path.join(process.env.APPDATA??path.join(homedir(),'AppData','Roaming'),'npm','node_modules','@openai','codex');
 try { const req=createRequire(path.join(npmRoot,'package.json')); const platformPackage=`@openai/codex-${process.platform}-${process.arch}`; const root=path.dirname(req.resolve(`${platformPackage}/package.json`)); for(const folder of ['bin','codex']) { const p=path.join(root,'vendor',triple,folder,name); if(existsSync(p)) return p; } } catch { /* Legacy package layout below. */ }
 for(const folder of ['bin','codex']) { const p=path.join(npmRoot,'vendor',triple,folder,name); if(existsSync(p)) return p; }
 throw new Error('Codex CLI was not found. Install @openai/codex, run codex login, then reconnect. You may also set CODEX_EXECUTABLE to its native executable.');
}
