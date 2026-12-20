// Run after the existing JP build. Preserve its generated public config verbatim.
const fs=require('node:fs');const p='netlify.toml';let s=fs.readFileSync(p,'utf8');
// Only non-secret deployment identifiers are embedded for runtime storage isolation.
const fn='netlify/functions/hairhouse.mjs';let code=fs.readFileSync(fn,'utf8');
if(process.env.NETLIFY==='true'){
  code=code.replaceAll('env.CONTEXT',JSON.stringify(process.env.CONTEXT||'disabled')).replaceAll('env.REVIEW_ID',JSON.stringify(process.env.REVIEW_ID||''));
  fs.writeFileSync(fn,code);
}

const route='[[redirects]]\n  from = "/hairhouse"\n  to = "/hairhouse/index.html"\n  status = 200\n  force = true\n\n';
// Existing generator writes invalid TOML. Keep the established catch-all without that invalid condition.
s=s.replace('  conditions = {Response = {404}}\n','');
if(!s.includes('from = "/hairhouse"'))s=s.replace('[[redirects]]',route+'[[redirects]]');
// Private planner host: on books.jpfinder.com.au only the planner (and its function, which Netlify serves before redirects) is reachable. Every other path goes to /hairhouse. Rules are host-specific, so jpfinder.com.au and the public JP site are untouched. HAIRHOUSE_PREVIEW_HOST_RULES=true (deploy previews only, unset by default) applies the same rules to that preview's own host so they can be tested before merge.
const hosts=['books.jpfinder.com.au'];if(process.env.HAIRHOUSE_PREVIEW_HOST_RULES==='true'&&/^https:\/\/deploy-preview-[0-9]+--[a-z0-9-]+\.netlify\.app\/?$/.test(process.env.DEPLOY_PRIME_URL||''))hosts.push(process.env.DEPLOY_PRIME_URL.replace(/^https:\/\//,'').replace(/\/$/,''));
const hostRule=(h,f,t,st)=>'[[redirects]]\n  from = "https://'+h+f+'"\n  to = "'+t+'"\n  status = '+st+'\n  force = true\n\n';
const hostRules=hosts.map(h=>hostRule(h,'/hairhouse/*','/hairhouse/:splat',200)+hostRule(h,'/robots.txt','/hairhouse/robots.txt',200)+hostRule(h,'/*','/hairhouse',302)).join('');
if(!s.includes('books.jpfinder.com.au'))s=s.replace('[[redirects]]\n  from = "/index.html"',()=>hostRules+'[[redirects]]\n  from = "/index.html"');
if(!s.includes('[functions]'))s+='\n[functions]\n  node_bundler = "esbuild"\n  included_files = ["node_modules/pdfjs-dist/build/pdf.mjs", "node_modules/pdfjs-dist/build/pdf.worker.mjs"]\n';
fs.writeFileSync(p,s);
// A real static shell survives Netlify's post-build config reload and pretty URLs.
(async()=>{const {APP}=await import('./netlify/functions/hairhouse.mjs');fs.mkdirSync('build/hairhouse',{recursive:true});fs.writeFileSync('build/hairhouse/index.html',APP);fs.writeFileSync('build/hairhouse/robots.txt','User-agent: *\nDisallow: /\n');fs.appendFileSync('build/_headers','\n/hairhouse/*\n  X-Robots-Tag: noindex, nofollow\n  Cache-Control: no-store\n');})().catch(e=>{console.error(e);process.exit(1)});
