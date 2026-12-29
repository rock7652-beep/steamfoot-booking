import {readdirSync,readFileSync,existsSync} from "node:fs";
import path from "node:path";
import ts from "typescript";
import {expect,it} from "vitest";

/**
 * Production clients have one pooled connection. A call inside prisma.$transaction / coursePrisma.$transaction /
 * courseTransaction that reaches the same outer client waits for its own connection until the pool times out: every
 * course balance and expiry notice failed that way. Fix a hit by passing `tx`. Add to `reviewed` only with a reason.
 */
const reviewed:Record<string,string>={
  readPreviewPlan:"the outer client is used only when no client is passed",
  courseCalendarRead:"receives the client but makes no database call with it",
  resolveStoreContext:"the limit checks call it only when no transaction is passed",
  enqueuePlanActivation:"reads the main client only for BEAUTY, whose transaction is another client",
  getPlanActivationEnabled:"reads the main client only for BEAUTY, whose transaction is another client",
  createDefaultPermissions:"store creation reaches it only outside a transaction: course stores refuse initial staff and write the owner through tx",
  resolveCentralMemberCustomerForStore:"the caller passes its transaction as the database argument",
};
const local=(sf:ts.SourceFile,name:string):ts.Node|undefined=>{
  const find=(n:ts.Node):ts.Node|undefined=>
    ts.isVariableDeclaration(n)&&n.name.getText()===name&&n.initializer?n.initializer:
    ts.isFunctionDeclaration(n)&&n.name?.text===name?n:ts.forEachChild(n,find);
  return find(sf);
};
const root=path.resolve("src"),clients=new Set(["prisma","coursePrisma","beautyPrisma"]);
const wrappers:Record<string,string>={courseTransaction:"coursePrisma",beautyTransaction:"beautyPrisma",beautyReadTransaction:"beautyPrisma"};
/** `database.$transaction` where `database` is a parameter or alias of a client. */
const bare=(n:ts.Expression):ts.Expression=>ts.isParenthesizedExpression(n)||ts.isAsExpression(n)?bare(n.expression):n;
type Fn={node:ts.FunctionLikeDeclaration;file:string};
type Touch=Map<string,string[]>;

function scan(sources:ts.SourceFile[],resolve:(from:string,spec:string)=>string|null){
  const fns=new Map<string,Fn>(),imports=new Map<string,Map<string,string>>();
  for(const sf of sources){
    const known=new Map<string,string>();imports.set(sf.fileName,known);
    const visit=(n:ts.Node):void=>{
      if(ts.isImportDeclaration(n)&&n.importClause?.namedBindings&&ts.isNamedImports(n.importClause.namedBindings)&&ts.isStringLiteral(n.moduleSpecifier)){
        const file=resolve(sf.fileName,n.moduleSpecifier.text);
        if(file)for(const e of n.importClause.namedBindings.elements)known.set(e.name.text,`${file}#${(e.propertyName??e.name).text}`);
      }
      if(ts.isVariableDeclaration(n)&&ts.isObjectBindingPattern(n.name)&&n.initializer){
        const spec=n.initializer.getText().match(/^await import\("([^"]+)"\)/)?.[1],file=spec&&resolve(sf.fileName,spec);
        if(file)for(const e of n.name.elements)known.set(e.name.getText(),`${file}#${(e.propertyName??e.name).getText()}`);
      }
      if(ts.isFunctionDeclaration(n)&&n.name&&n.body)fns.set(`${sf.fileName}#${n.name.text}`,{node:n,file:sf.fileName});
      if(ts.isVariableDeclaration(n)&&ts.isIdentifier(n.name)&&n.initializer&&n.parent.parent.parent===sf){
        const value=ts.isCallExpression(n.initializer)&&n.initializer.arguments[0]?n.initializer.arguments[0]:n.initializer;
        if(ts.isArrowFunction(value)||ts.isFunctionExpression(value))fns.set(`${sf.fileName}#${n.name.text}`,{node:value,file:sf.fileName});
      }
      ts.forEachChild(n,visit);
    };
    visit(sf);
  }
  const memo=new Map<string,Touch>();
  function touches(key:string,argc:number,stack:string[]):Touch{
    const id=`${key}/${argc}`,hit=memo.get(id);
    if(hit)return hit;
    const fn=fns.get(key),out:Touch=new Map();
    if(!fn||stack.includes(id)||stack.length>5)return out;
    fn.node.parameters.forEach((p,i)=>{const d=p.initializer?.getText();if(d&&clients.has(d)&&i>=argc)out.set(d,[]);});
    if(fn.node.body)walk(fn.node.body,fn.file,out,[...stack,id]);
    memo.set(id,out);return out;
  }
  function walk(node:ts.Node,file:string,out:Touch,stack:string[]){
    const visit=(n:ts.Node):void=>{
      // Work handed to after() runs once the transaction has ended.
      if(ts.isCallExpression(n)&&ts.isIdentifier(n.expression)&&["after","rememberDeliveredNoticeQuotesLater"].includes(n.expression.text))return;
      if(ts.isPropertyAccessExpression(n)&&ts.isIdentifier(n.expression)&&clients.has(n.expression.text)&&imports.get(file)?.has(n.expression.text)&&!out.has(n.expression.text))out.set(n.expression.text,[]);
      if(ts.isCallExpression(n)&&ts.isIdentifier(n.expression)){
        const name=n.expression.text,key=imports.get(file)?.get(name)??`${file}#${name}`;
        if(!(name in reviewed)){
          if(fns.has(key))for(const [c,via] of touches(key,n.arguments.length,stack))if(!out.has(c))out.set(c,[name,...via]);
          for(const a of n.arguments)if(ts.isIdentifier(a)&&clients.has(a.text)&&!out.has(a.text))out.set(a.text,[name]);
        }
      }
      ts.forEachChild(n,visit);
    };
    visit(node);
  }
  const hits:string[]=[];
  for(const sf of sources){
    const visit=(n:ts.Node):void=>{
      if(ts.isCallExpression(n)){
        const callee=n.expression,own=ts.isPropertyAccessExpression(callee)&&callee.name.text==="$transaction"?bare(callee.expression).getText():null;
        const client=own??(ts.isIdentifier(callee)&&Object.hasOwn(wrappers,callee.text)?wrappers[callee.text]:null);
        // The callback may be a named function declared in the same file.
        const work=!client?undefined:n.arguments.map(a=>ts.isIdentifier(a)?local(sf,a.text):a).find(a=>a&&(ts.isArrowFunction(a)||ts.isFunctionExpression(a)||ts.isFunctionDeclaration(a))) as ts.ArrowFunction|undefined;
        if(own&&work&&!clients.has(own)){
          const uses=(m:ts.Node):boolean=>ts.isPropertyAccessExpression(m)&&m.expression.getText()===own||!!ts.forEachChild(m,c=>uses(c)||undefined);
          if(uses(work.body))hits.push(`${path.relative(root,sf.fileName)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line+1} ${own}`);
        }
        if(client&&work){
          const out:Touch=new Map();walk(work.body,sf.fileName,out,[]);
          for(const [used,via] of out)if(used===client||!clients.has(client))hits.push(`${path.relative(root,sf.fileName)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line+1} ${client} ${via.join(" > ")}`);
        }
      }
      ts.forEachChild(n,visit);
    };
    visit(sf);
  }
  return hits;
}
const parse=(file:string,text:string)=>ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true,file.endsWith("x")?ts.ScriptKind.TSX:ts.ScriptKind.TS);

it("detects the outer client through a helper and accepts tx",()=>{
  const file=(call:string)=>[parse(`${root}/a.ts`,`import {prisma} from "@/lib/db";
    async function helper(db=prisma){return db.store.findFirst();}
    export const run=()=>prisma.$transaction(async tx=>{await ${call};});`)];
  const db=()=>`${root}/lib/db.ts`;
  expect(scan(file("helper()"),db)).toHaveLength(1);
  expect(scan(file("prisma.store.findFirst()"),db)).toHaveLength(1);
  expect(scan(file("helper(tx)"),db)).toEqual([]);
  const alias=(call:string)=>[parse(`${root}/a.ts`,`export const run=(database:any)=>database.$transaction(async tx=>{await ${call};});`)];
  expect(scan(alias("database.store.findFirst()"),db)).toHaveLength(1);
  expect(scan(alias("tx.store.findFirst()"),db)).toEqual([]);
  const named=[parse(`${root}/a.ts`,`import {prisma} from "@/lib/db";
    const work=async tx=>{await prisma.store.findFirst();};export const run=()=>prisma.$transaction(work,{timeout:1});`)];
  expect(scan(named,db)).toHaveLength(1);
  const beauty=(call:string)=>[parse(`${root}/a.ts`,`import {beautyPrisma} from "@/lib/beauty-db";
    export const run=()=>beautyTransaction(a,async tx=>{await ${call};});`)];
  expect(scan(beauty("beautyPrisma.beautyEvent.findFirst()"),db)).toHaveLength(1);
  expect(scan(beauty("tx.beautyEvent.findFirst()"),db)).toEqual([]);
});
it("no transaction asks for a second connection",()=>{
  const files=(readdirSync(root,{recursive:true}) as string[]).filter(f=>/\.tsx?$/.test(f)&&!/\.test\.|__tests__/.test(f)).map(f=>path.join(root,f));
  const resolve=(from:string,spec:string)=>{
    const base=spec.startsWith("@/")?path.join(root,spec.slice(2)):spec.startsWith(".")?path.join(path.dirname(from),spec):null;
    return base&&["",".ts",".tsx","/index.ts"].map(e=>base+e).find(f=>/\.tsx?$/.test(f)&&existsSync(f))||null;
  };
  expect(scan(files.map(f=>parse(f,readFileSync(f,"utf8"))),resolve)).toEqual([]);
},60000);
